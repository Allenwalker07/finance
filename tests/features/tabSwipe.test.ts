import { swipeTarget } from '../../src/features/nav/useTabSwipe';

jest.mock('expo-haptics', () => ({}));
jest.mock('expo-router', () => ({}));
jest.mock('react-native', () => ({ PanResponder: {} }));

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
