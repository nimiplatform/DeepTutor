import { existsSync } from 'node:fs';
import { pythonExecutable, setupMarker } from './nimi-python-path.mjs';

if (!existsSync(pythonExecutable) || !existsSync(setupMarker)) await import('./setup-nimi-python.mjs');
