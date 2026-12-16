/**
 * Keeps one visible YouTube player in step with the room's shared clock, using YouTube's official
 * IFrame player. The script is fetched only after someone chooses to listen.
 */
const API = 'https://www.youtube.com/iframe_api';
const DRIFT = 1; // seconds out of step before the player is moved
const MAX_FIXES = 4; // per song, so a video that will not hold its place is left alone

let loading = null;
function loadApi() {
  loading ??= new Promise((resolve, reject) => {
    const fail = () => { loading = null; reject(new Error('YouTube did not load')); };
    const timer = setTimeout(fail, 15_000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); resolve(window.YT); };
    const tag = Object.assign(document.createElement('script'), { src: API });
    tag.onerror = () => { clearTimeout(timer); tag.remove(); fail(); };
    document.head.append(tag);
  });
  return loading;
}

export class Jukebox {
  /** onProblem(text or null) reports playback trouble; onEnded(key) says a song finished. */
  constructor(box, { volume, onProblem, onEnded }) {
    Object.assign(this, { box, volume, onProblem, onEnded, key: null, playing: null, ready: false, fixes: 0, fixedAt: 0 });
    this.timer = setInterval(() => this.keepTime(), 3000);
  }

  /** music: the room's music state; receivedAt: when this browser got it. */
  update(music, receivedAt) {
    this.music = music;
    this.receivedAt = receivedAt;
    if (!this.started) { this.started = true; this.open(); }
    this.apply();
  }

  /** Where the room is in the song, in seconds. */
  place() { return (this.music.elapsed + (this.music.playing ? Date.now() - this.receivedAt : 0)) / 1000; }

  async open() {
    try {
      const YT = await loadApi();
      if (this.closed) return;
      const spot = document.createElement('div');
      this.box.append(spot);
      this.player = new YT.Player(spot, {
        width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, origin: window.location.origin },
        events: {
          onReady: () => { if (this.closed) return; this.ready = true; this.player.setVolume(this.volume); this.apply(); },
          onStateChange: ({ data }) => this.changed(data),
          onError: ({ data }) => this.onProblem(data === 101 || data === 150 ? 'This video cannot play on other sites. Skip it and try another upload.'
            : data === 100 ? 'This video is private or was removed.' : 'YouTube could not play this video here.'),
          onAutoplayBlocked: () => this.onProblem('Press play on the video to start listening.'),
        },
      });
    } catch { if (!this.closed) this.onProblem('YouTube did not load. Check your connection or ad blocker, then stop and listen again.'); }
  }

  apply() {
    const { current, playing } = this.music;
    if (!this.ready || !current) return;
    if (current.key !== this.key) {
      Object.assign(this, { key: current.key, playing, fixes: 0, reported: false });
      this.onProblem(null);
      const song = { videoId: current.videoId, startSeconds: Math.floor(this.place()) };
      if (playing) this.player.loadVideoById(song); else this.player.cueVideoById(song);
    } else if (playing !== this.playing) {
      this.playing = playing;
      if (playing) { this.player.seekTo(this.place(), true); this.player.playVideo(); } else this.player.pauseVideo();
    }
  }

  changed(data) {
    if (this.closed || !this.music.current) return;
    const { PLAYING, ENDED } = window.YT.PlayerState;
    if (data === PLAYING) { this.onProblem(null); this.keepTime(); }
    if (data === ENDED) this.finished();
  }

  /** Someone dragging their own video to the end must not skip the song for the table. */
  finished() {
    if (!this.music.playing || this.reported || this.key !== this.music.current?.key) return;
    if (this.place() < this.player.getDuration() - 6) { this.player.seekTo(this.place(), true); return; }
    this.reported = true;
    this.onEnded(this.key);
  }

  /**
   * Songs like this one, from the Mix YouTube makes for every song. Uses the same visible player, so it
   * is only for when the song is over. Empty when the room does not need any or YouTube has none.
   */
  async suggestions() {
    const { auto, queue, fresh, current } = this.music;
    if (!auto || queue.length || fresh || !this.ready || !current) return [];
    this.reported = true;
    this.player.cuePlaylist({ listType: 'playlist', list: `RD${current.videoId}`, index: 0 });
    for (let i = 0; i < 20 && !this.closed && this.key === this.music.current?.key; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const ids = this.player.getPlaylist?.();
      if (ids?.length) return ids.slice(0, 50);
    }
    return [];
  }

  keepTime() {
    if (!this.ready || !this.music?.playing || this.key !== this.music.current?.key) return;
    const { PLAYING, PAUSED, BUFFERING } = window.YT.PlayerState;
    const now = this.player.getPlayerState();
    const length = this.player.getDuration();
    const place = this.place();
    // The room's clock has passed the end: move on, even if this player is stalled or paused.
    if (length > 0 && place > length + (now === PLAYING ? 2 : 8) && [PLAYING, PAUSED, BUFFERING].includes(now)) { this.finished(); return; }
    if (now !== PLAYING) return; // paused by this listener, an advert or loading
    if (Math.abs(this.player.getCurrentTime() - place) < DRIFT || this.fixes >= MAX_FIXES || Date.now() - this.fixedAt < 5000) return;
    this.fixes += 1;
    this.fixedAt = Date.now();
    this.player.seekTo(place, true);
  }

  setVolume(volume) { this.volume = volume; if (this.ready) this.player.setVolume(volume); }

  close() {
    this.closed = true;
    clearInterval(this.timer);
    this.player?.destroy?.();
    this.box.replaceChildren();
  }
}
