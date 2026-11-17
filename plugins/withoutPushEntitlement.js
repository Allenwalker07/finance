/**
 * expo-notifications always adds the `aps-environment` (Push Notifications) entitlement. A free Apple
 * ID ("Personal Team") can't sign that capability, so the build would fail. This app only uses local
 * notifications, which need no entitlement, so the key is removed on every `expo prebuild`.
 * Listed FIRST in app.json: entitlement mods run in reverse order, so this runs after expo-notifications adds the key.
 */
const { withEntitlementsPlist } = require('expo/config-plugins');

module.exports = function withoutPushEntitlement(config) {
  return withEntitlementsPlist(config, (cfg) => {
    delete cfg.modResults['aps-environment'];
    return cfg;
  });
};
