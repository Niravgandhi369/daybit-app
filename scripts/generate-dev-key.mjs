import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const projectRoot = path.resolve(__dirname, '..')
const secretsDir = path.resolve(projectRoot, 'secrets')
const privateKeyPath = path.resolve(secretsDir, 'daybit-dev.pem')

/**
 * Calculates the deterministic 32-character Chromium extension ID
 * from an RSA SubjectPublicKeyInfo (DER) public key buffer.
 *
 * Algorithm matches Chromium crx_file::id_util::GenerateId:
 * First 16 bytes (128 bits) of SHA-256 hash mapped to characters 'a' through 'p'.
 */
export function calculateChromiumExtensionId(publicKeyDer) {
  const hash = crypto.createHash('sha256').update(publicKeyDer).digest()
  return Array.from(hash.subarray(0, 16))
    .map((b) => String.fromCharCode(97 + (b >> 4)) + String.fromCharCode(97 + (b & 0x0f)))
    .join('')
}

/**
 * Loads or securely generates the offline Daybit development keypair.
 * The private key is stored exclusively in secrets/daybit-dev.pem (gitignored).
 *
 * Returns:
 * {
 *   privateKeyPem: string,
 *   publicKeyDer: Buffer,
 *   publicKeyBase64: string,
 *   extensionId: string
 * }
 */
export function getOrCreateDevKeypair() {
  if (!fs.existsSync(secretsDir)) {
    fs.mkdirSync(secretsDir, { recursive: true })
  }

  let privateKeyPem
  if (fs.existsSync(privateKeyPath)) {
    privateKeyPem = fs.readFileSync(privateKeyPath, 'utf8')
  } else {
    const { privateKey } = crypto.generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'der' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    privateKeyPem = privateKey
    fs.writeFileSync(privateKeyPath, privateKeyPem, { mode: 0o600 })
  }

  const pubKeyObj = crypto.createPublicKey(privateKeyPem)
  const publicKeyDer = pubKeyObj.export({ type: 'spki', format: 'der' })
  const publicKeyBase64 = publicKeyDer.toString('base64')
  const extensionId = calculateChromiumExtensionId(publicKeyDer)

  return {
    privateKeyPath,
    publicKeyDer,
    publicKeyBase64,
    extensionId,
  }
}

// When executed directly, print dev key metadata
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  const info = getOrCreateDevKeypair()
  console.log('Daybit Chromium Development Keypair Information:')
  console.log('--------------------------------------------------')
  console.log(`Private Key Path: ${info.privateKeyPath} (GITIGNORED)`)
  console.log(`Deterministic Extension ID: ${info.extensionId}`)
  console.log(`Public Key Base64 Length:   ${info.publicKeyBase64.length} chars`)
  console.log(`Allowed Origin:             chrome-extension://${info.extensionId}/`)
  console.log('--------------------------------------------------')
}

