/**
 * Home Screen quick actions: long-press the app icon for Add expense, Add income, Transfer or Search.
 * Static items in Info.plist (no code runs to create them); modules/home-actions reports which one was
 * chosen, and src/features/homeActions routes it.
 */
const { withInfoPlist } = require('expo/config-plugins');

const ITEMS = [
  { type: 'add-expense', title: 'Add expense', symbol: 'minus.circle' },
  { type: 'add-income', title: 'Add income', symbol: 'plus.circle' },
  { type: 'transfer', title: 'Transfer', symbol: 'arrow.left.arrow.right' },
  { type: 'search', title: 'Search', symbol: 'magnifyingglass' },
];

module.exports = function withHomeActions(config) {
  return withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationShortcutItems = ITEMS.map((i) => ({
      UIApplicationShortcutItemType: i.type,
      UIApplicationShortcutItemTitle: i.title,
      UIApplicationShortcutItemIconSymbolName: i.symbol,
    }));
    return cfg;
  });
};

module.exports.ITEMS = ITEMS;
