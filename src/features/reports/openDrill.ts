import { router } from 'expo-router';

import type { Figure } from '../../domain/summary';

/** Open the drill-down for any figure (see src/app/drill.tsx). */
export function openDrill(figure: Figure) {
  router.push({ pathname: '/drill', params: { f: JSON.stringify(figure) } });
}
