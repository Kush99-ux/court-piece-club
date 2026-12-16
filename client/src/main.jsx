import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react'; // ADDED
import '@fontsource/marcellus';
import '@fontsource-variable/figtree';
import './styles.css';
import App from './App.jsx';
import { preloadCards } from './Card.jsx'; // ADDED

// CHANGED: reducedMotion="user" turns Motion's movement off for people who ask their device for less motion
preloadCards(); // ADDED: fetch and decode all 52 card faces now, before the first deal
createRoot(document.getElementById('root')).render(<MotionConfig reducedMotion="user"><App /></MotionConfig>);
