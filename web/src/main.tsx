import { createRoot } from 'react-dom/client';
import '@fontsource/lalezar';
import '@fontsource/ibm-plex-sans-arabic/400.css';
import '@fontsource/ibm-plex-sans-arabic/600.css';
import './styles.css';
import './catbomb/catbomb.css';
import { Root } from './Root';

createRoot(document.getElementById('root')!).render(<Root />);
