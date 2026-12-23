import { createRoot } from 'react-dom/client';
import '@fontsource/lalezar';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import './catbomb.css';
import { CatBombApp } from './App';

createRoot(document.getElementById('root')!).render(<CatBombApp />);
