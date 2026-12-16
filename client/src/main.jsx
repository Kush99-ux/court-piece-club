import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react'; // ADDED
import '@fontsource/marcellus';
import '@fontsource-variable/figtree';
import './styles.css';
import App from './App.jsx';

// CHANGED: reducedMotion="user" turns Motion's movement off for people who ask their device for less motion
createRoot(document.getElementById('root')).render(<MotionConfig reducedMotion="user"><App /></MotionConfig>);
