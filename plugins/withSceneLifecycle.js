/**
 * iOS 27 refuses to launch apps built with the iOS 27 SDK unless they adopt the UIScene life cycle
 * (crash: _UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption, SIGTRAP at launch).
 * Expo SDK 57 ships `ExpoAppSceneDelegate` for this, but the default template doesn't wire it up.
 *
 * This plugin, applied on every `expo prebuild`:
 *  1. Declares a scene manifest in Info.plist pointing at EXExpoAppSceneDelegate.
 *  2. Makes AppDelegate conform to ExpoReactNativeFactoryProvider and stops it creating the
 *     window itself — the scene delegate creates the window and starts React Native.
 * Remove once Expo's template does this by default.
 */
const { withAppDelegate, withInfoPlist } = require('expo/config-plugins');

const START_RN_BLOCK = /\n#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([\s\S]*?\)\n#endif\n/;
const CLASS_DECL = 'class AppDelegate: ExpoAppDelegate {';
const MARKER = '// [withSceneLifecycle] React Native is started by ExpoAppSceneDelegate';

function patchAppDelegate(src) {
  if (src.includes(MARKER)) return src;
  if (!src.includes(CLASS_DECL)) throw new Error('withSceneLifecycle: AppDelegate class declaration not found; template changed');
  if (!START_RN_BLOCK.test(src)) throw new Error('withSceneLifecycle: window/startReactNative block not found; template changed');
  return src
    .replace(CLASS_DECL, 'class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {')
    .replace(START_RN_BLOCK, `\n    ${MARKER}\n`);
}

module.exports = function withSceneLifecycle(config) {
  config = withInfoPlist(config, (cfg) => {
    cfg.modResults.UIApplicationSceneManifest = {
      UIApplicationSupportsMultipleScenes: false,
      UISceneConfigurations: {
        UIWindowSceneSessionRoleApplication: [
          { UISceneConfigurationName: 'Default Configuration', UISceneDelegateClassName: 'EXExpoAppSceneDelegate' },
        ],
      },
    };
    return cfg;
  });
  return withAppDelegate(config, (cfg) => {
    if (cfg.modResults.language !== 'swift') throw new Error('withSceneLifecycle expects a Swift AppDelegate');
    cfg.modResults.contents = patchAppDelegate(cfg.modResults.contents);
    return cfg;
  });
};

module.exports.patchAppDelegate = patchAppDelegate;
