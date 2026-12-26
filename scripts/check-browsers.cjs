const fs = require('fs')
const { execSync } = require('child_process')

const browsers = [
  { name: 'Google Chrome', path: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
  { name: 'Microsoft Edge', path: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
  { name: 'Mozilla Firefox', path: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' },
  { name: 'Brave', path: 'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe' },
]

console.log('Host Environment Browser Inspection:\n')

for (const b of browsers) {
  if (fs.existsSync(b.path)) {
    try {
      // Use powershell without $ variables by using wmic or powershell (Get-Item ...).VersionInfo
      const cmd = `powershell -NoProfile -Command "(Get-Item '${b.path}').VersionInfo.ProductVersion"`
      const ver = execSync(cmd, { encoding: 'utf8' }).trim()
      console.log(`✔ ${b.name}: Installed at "${b.path}" (Version: ${ver})`)
    } catch {
      console.log(`✔ ${b.name}: Installed at "${b.path}"`)
    }
  } else {
    console.log(`❌ ${b.name}: NOT FOUND`)
  }
}

