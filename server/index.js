import { createApp } from './app.js';

const { server, close, config } = createApp();
server.listen(config.port, '0.0.0.0', () => console.log(`Court Piece Club is running on http://localhost:${config.port}`));

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
