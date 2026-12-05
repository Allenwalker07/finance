import { dragOffset, neighbours, pictureFor, pictureLook, settleDuration, swipeTarget } from '../../src/features/nav/tabPager';

// The paging rules are pure (src/features/nav/tabPager.ts), so nothing native is needed here.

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
  it('ignores a drag whose finger flicked back the other way at the end', () => {
    expect(swipeTarget('/activity', -80, 0.6)).toBeNull();
    expect(swipeTarget('/activity', -80, 0.2)).toBe('/reports');
  });
});

describe('neighbours', () => {
  it('names the tabs either side, with none past the ends', () => {
    expect(neighbours('/')).toEqual({ left: null, right: '/activity' });
    expect(neighbours('/reports')).toEqual({ left: '/activity', right: '/plan' });
    expect(neighbours('/plan')).toEqual({ left: '/reports', right: null });
  });
});

describe('dragOffset', () => {
  it('follows the finger towards a neighbouring tab', () => {
    expect(dragOffset('/activity', -120, 400)).toBe(-120);
    expect(dragOffset('/activity', 90, 400)).toBe(90);
  });
  it('resists past the first and last tab', () => {
    expect(dragOffset('/', 100, 400)).toBe(25);
    expect(dragOffset('/plan', -100, 400)).toBe(-25);
    expect(dragOffset('/', -100, 400)).toBe(-100);
  });
  it('never moves further than one page, and not at all off the tabs', () => {
    expect(dragOffset('/activity', -900, 400)).toBe(-400);
    expect(dragOffset('/settings', -100, 400)).toBe(0);
  });
});

describe('settleDuration', () => {
  it('slides the rest of the way in 120 to 260 ms, faster for a fast flick', () => {
    expect(settleDuration(400, 0)).toBe(260);
    expect(settleDuration(-300, -0.1)).toBe(250);
    expect(settleDuration(300, 3)).toBe(120);
    expect(settleDuration(10, 0)).toBe(120);
  });
});

describe('tab pictures and the look they were taken under', () => {
  const shown = pictureLook('real', false, '#F2F2F7', '#2B7671');
  const hidden = pictureLook('real', true, '#F2F2F7', '#2B7671');

  it('a picture taken with balances showing is never shown once "Hide balances" is on', () => {
    expect(pictureFor({ uri: 'home.jpg', look: shown }, hidden)).toBeUndefined();
    expect(pictureFor({ uri: 'home.jpg', look: hidden }, hidden)).toBe('home.jpg');
  });

  it('a theme or accent change retires old pictures too', () => {
    expect(pictureFor({ uri: 'home.jpg', look: shown }, pictureLook('real', false, '#000000', '#2B7671'))).toBeUndefined();
    expect(pictureFor({ uri: 'home.jpg', look: shown }, pictureLook('real', false, '#F2F2F7', '#0A64C8'))).toBeUndefined();
    expect(pictureFor(undefined, shown)).toBeUndefined();
  });

  it('the demo never shows a picture of real data, or the other way round', () => {
    const demo = pictureLook('demo', false, '#F2F2F7', '#2B7671');
    expect(pictureFor({ uri: 'real-activity.jpg', look: shown }, demo)).toBeUndefined();
    expect(pictureFor({ uri: 'demo-activity.jpg', look: demo }, shown)).toBeUndefined();
  });
});
