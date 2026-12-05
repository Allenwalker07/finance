import { swipeTarget } from '../../src/features/nav/useTabSwipe';

jest.mock('expo-haptics', () => ({}));
jest.mock('expo-router', () => ({}));
// react-native is not mocked: jest-expo's preset already stubs its native parts and its
// setup needs the real Platform. A partial mock that spreads jest.requireActual doesn't
// work either: the spread reads every lazy export and DevMenu throws in Node.

describe('swipeTarget', () => {
  it('moves to the neighbouring tab in the direction of the swipe', () => {
    expect(swipeTarget('/', -80, 0)).toBe('/activity');
    expect(swipeTarget('/activity', 80, 0)).toBe('/');
    expect(swipeTarget('/reports', -80, 0)).toBe('/plan');
  });
  it('stops at the ends, ignores short slow drags and non-tab pages', () => {
    expect(swipeTarget('/', 80, 0)).toBeNull();
    expect(swipeTarget('/plan', -80, 0)).toBeNull();
    expect(swipeTarget('/activity', -20, 0.1)).toBeNull();
    expect(swipeTarget('/settings', -80, 0)).toBeNull();
  });
  it('accepts a short, fast flick', () => {
    expect(swipeTarget('/activity', -30, -0.6)).toBe('/reports');
  });
});
