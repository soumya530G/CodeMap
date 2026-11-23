import { createContext } from 'react';
import type { ColorMode } from './data';

/** The current colour mode ("by type" / "per file"). Components that draw colours read it so they re-render when it changes. */
export const ColorModeContext = createContext<ColorMode>('type');
