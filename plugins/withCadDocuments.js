const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

const mimeTypes = [
  'image/vnd.dwg', 'image/x-dwg', 'application/acad', 'application/x-acad',
  'application/dwg', 'application/x-dwg', 'application/vnd.dwg',
  'image/vnd.dxf', 'image/x-dxf', 'application/dxf', 'application/x-dxf',
  'application/vnd.dxf',
];
const octet = 'application/octet-stream';

const filter = (action, data) => ({
  action: [{ $: { 'android:name': 'android.intent.action.' + action } }],
  category: [{ $: { 'android:name': 'android.intent.category.DEFAULT' } }],
  data: data.map(($) => ({ $ })),
});

module.exports = function withCadDocuments(config) {
  config = withAndroidManifest(config, (result) => {
    const manifest = result.modResults.manifest;
    manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    const permissions = manifest['uses-permission'] ?? [];
    manifest['uses-permission'] = permissions.filter((p) => p.$['android:name'] !== 'android.permission.INTERNET');
    manifest['uses-permission'].push({ $: {
      'android:name': 'android.permission.INTERNET', 'tools:node': 'remove',
    } });
    const activity = AndroidConfig.Manifest.getMainActivityOrThrow(result.modResults);
    activity['intent-filter'] ??= [];
    const known = mimeTypes.map((mime) => ({ 'android:mimeType': mime }));
    const binary = { 'android:mimeType': octet };
    activity['intent-filter'].push(filter('VIEW', known));
    // SEND carries its URI in EXTRA_STREAM, so Android can match only the MIME type.
    activity['intent-filter'].push(filter('SEND', [...known, binary]));
    for (const extension of ['dwg', 'dxf', 'DWG', 'DXF']) {
      const uris = [
        { 'android:scheme': 'file' }, { 'android:scheme': 'content' },
        { 'android:host': '*' }, { 'android:pathSuffix': '.' + extension },
        { 'android:pathPattern': '.*\\\\.' + extension },
      ];
      activity['intent-filter'].push(filter('VIEW', uris), filter('VIEW', [...uris, binary]));
    }
    return result;
  });
  return withDangerousMod(config, ['android', async (result) => {
    const root = result.modRequest.projectRoot;
    const native = result.modRequest.platformProjectRoot;
    const debugPath = path.join(native, 'app/src/debug/AndroidManifest.xml');
    const debug = await AndroidConfig.Manifest.readAndroidManifestAsync(debugPath);
    debug.manifest['uses-permission'] ??= [];
    if (!debug.manifest['uses-permission'].some((p) => p.$['android:name'] === 'android.permission.INTERNET')) {
      debug.manifest['uses-permission'].push({ $: { 'android:name': 'android.permission.INTERNET' } });
      await AndroidConfig.Manifest.writeAndroidManifestAsync(debugPath, debug);
    }
    execFileSync(process.execPath, ['scripts/bundle-renderer.mjs', path.join(native, 'app/src/main/assets/pafta')], {
      cwd: root, stdio: 'inherit',
    });
    return result;
  }]);
};
