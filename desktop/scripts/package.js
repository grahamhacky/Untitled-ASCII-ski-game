// Packages the desktop app into a ready-to-ship game folder, then zips it.
//   node scripts/package.js win32|linux|darwin
// Output: release/SENJE Freestyle-<platform>-x64/ and release/SENJE-Freestyle-<platform>-x64.zip
//
// On Windows builds the exe gets its icon and version info from build/winres.json.
// Doing that from Linux uses go-winres (go install github.com/tc-hib/go-winres@latest)
// instead of rcedit, which would need Wine.

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const platform = process.argv[2] || 'win32';
const root = path.join(__dirname, '..');
const out = path.join(root, 'release');

(async () => {
  const { packager } = await import('@electron/packager');
  const [dir] = await packager({
    dir: root,
    out,
    platform,
    arch: 'x64',
    name: 'SENJE Freestyle',
    executableName: platform === 'linux' ? 'senje-freestyle' : 'SENJE Freestyle',
    appVersion: require('../package.json').version,
    appCopyright: 'SENJE',
    overwrite: true,
    asar: true,
    prune: true,
    // only what the app needs at runtime
    ignore: [/^\/release($|\/)/, /^\/scripts($|\/)/, /^\/build\/(winres\.json|icon-256\.png)$/, /^\/package-lock\.json$/, /^\/\.gitignore$/, /^\/node_modules($|\/)/],
  });
  console.log('packaged:', dir);

  if (platform === 'win32') {
    const exe = path.join(dir, 'SENJE Freestyle.exe');
    const winres = findWinres();
    if (winres) {
      execFileSync(winres, ['patch', '--no-backup', '--in', path.join(root, 'build', 'winres.json'), exe], { stdio: 'inherit' });
      console.log('icon and version info set');
    } else {
      console.warn('go-winres not found: the exe keeps the default Electron icon');
    }
  }

  const zip = path.join(out, `SENJE-Freestyle-${platform}-x64.zip`);
  fs.rmSync(zip, { force: true });
  execFileSync('zip', ['-qry', zip, path.basename(dir)], { cwd: out, stdio: 'inherit' });
  console.log('zip:', zip, (fs.statSync(zip).size / 1048576).toFixed(0) + ' MB');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

function findWinres() {
  const home = process.env.HOME || process.env.USERPROFILE || '';
  for (const c of [path.join(home, 'go', 'bin', 'go-winres'), path.join(home, 'go', 'bin', 'go-winres.exe')]) {
    if (fs.existsSync(c)) return c;
  }
  try {
    execFileSync('go-winres', ['help'], { stdio: 'ignore' });
    return 'go-winres';
  } catch {
    return null;
  }
}
