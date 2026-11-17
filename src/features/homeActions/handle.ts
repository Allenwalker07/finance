/** Opens the screen for a Home Screen quick action (plugins/withHomeActions.js declares them). */
import { router } from 'expo-router';

import { takePendingHomeAction } from '../../../modules/home-actions';

const ROUTES: Record<string, Parameters<typeof router.push>[0]> = {
  'add-expense': { pathname: '/entry', params: { type: 'expense' } },
  'add-income': { pathname: '/entry', params: { type: 'income' } },
  transfer: { pathname: '/entry', params: { type: 'transfer' } },
  search: { pathname: '/activity', params: { focus: 'search' } },
};

/** Takes the pending quick action, if any, and opens its screen. Safe to call any number of times. */
export function handlePendingHomeAction(): void {
  const type = takePendingHomeAction();
  const route = type ? ROUTES[type] : undefined;
  if (!route) return;
  if (router.canDismiss()) router.dismissAll();
  router.push(route);
}
