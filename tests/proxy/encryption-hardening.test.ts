import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { FileStore } from '../../src/main/store/fileStore.ts'

const root = process.cwd()

test('FileStore encrypts with salted HKDF-SHA256 (q2a-enc-v2:) and remains backward-compatible with c2a-enc-v2:/c2a-enc-v1:', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota2api-enc-test-'))
  try {
    const secret = 'test-strong-secret-key-2026'
    const store1 = new FileStore<{ secretField: string }>({
      name: 'data',
      cwd: tmpDir,
      defaults: { secretField: 'initial' },
      encryptionKey: secret,
    })

    const raw1 = fs.readFileSync(path.join(tmpDir, 'data.json'), 'utf8')
    assert.ok(raw1.startsWith('q2a-enc-v2:'), 'Expected salted q2a v2 encryption prefix')
    assert.ok(!raw1.includes('initial'), 'Plaintext must not appear in encrypted file')

    // Re-writing same value produces different ciphertext due to fresh random salt + IV
    store1.set('secretField', 'initial')
    const raw2 = fs.readFileSync(path.join(tmpDir, 'data.json'), 'utf8')
    assert.ok(raw2.startsWith('q2a-enc-v2:'))
    assert.notEqual(raw1, raw2)

    // Re-opening with same key decrypts properly
    const store2 = new FileStore<{ secretField: string }>({
      name: 'data',
      cwd: tmpDir,
      defaults: { secretField: '' },
      encryptionKey: secret,
    })
    assert.equal(store2.get('secretField'), 'initial')

    // Re-opening with wrong key throws
    assert.throws(() => {
      new FileStore<{ secretField: string }>({
        name: 'data',
        cwd: tmpDir,
        defaults: { secretField: '' },
        encryptionKey: 'wrong-key',
      })
    })


    // Backward compatibility: legacy c2a-enc-v2 payload decrypts cleanly
    const legacyV2Raw = raw1.replace(/^q2a-enc-v2:/, 'c2a-enc-v2:')
    fs.writeFileSync(path.join(tmpDir, 'legacy-v2.json'), legacyV2Raw, 'utf8')
    const storeV2Legacy = new FileStore<{ secretField: string }>({
      name: 'legacy-v2',
      cwd: tmpDir,
      defaults: { secretField: '' },
      encryptionKey: secret,
    })
    assert.equal(storeV2Legacy.get('secretField'), 'initial')

    // Backward compatibility: manually write a legacy c2a-enc-v1 payload and ensure it decrypts
    const legacyKey = crypto.createHash('sha256').update(secret, 'utf8').digest()
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', legacyKey, iv)
    const enc = Buffer.concat([cipher.update(JSON.stringify({ secretField: 'legacy-value' }), 'utf8'), cipher.final()])
    const tag = cipher.getAuthTag()
    const legacyRaw = `c2a-enc-v1:${Buffer.concat([iv, tag, enc]).toString('base64')}`
    fs.writeFileSync(path.join(tmpDir, 'legacy.json'), legacyRaw, 'utf8')

    const legacyStore = new FileStore<{ secretField: string }>({
      name: 'legacy',
      cwd: tmpDir,
      defaults: { secretField: '' },
      encryptionKey: secret,
    })
    assert.equal(legacyStore.get('secretField'), 'legacy-value')
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
})

test('StoreManager and packaging scripts avoid hardcoded primary keys, env-leaked secrets, and unsafe shell patterns', () => {
  const storeSource = fs.readFileSync(path.resolve(root, 'src/main/store/store.ts'), 'utf8')
  assert.match(storeSource, /getOrCreateDesktopMasterKey/)
  assert.match(storeSource, /getOrCreateWebEncryptionKey/)
  assert.match(storeSource, /QUOTA2API_ENCRYPTION_KEY_FILE/)
  assert.match(storeSource, /chmodSync\(backupPath,\s*0o600\)/)
  assert.match(storeSource, /plaintextFallbackWarned/)

  const dockerScript = fs.readFileSync(path.resolve(root, 'packaging/docker/docker-container.sh'), 'utf8')
  assert.match(dockerScript, /QUOTA2API_ENCRYPTION_KEY_FILE=\/data\/\.encryption-key/)
  assert.doesNotMatch(dockerScript, /for old in \$\(/)

  const fnosMain = fs.readFileSync(path.resolve(root, 'packaging/fnos/cmd/main'), 'utf8')
  assert.match(fnosMain, /QUOTA2API_WEB_PASSWORD_FILE=/)
  assert.match(fnosMain, /QUOTA2API_API_KEY_FILE=/)
  assert.match(fnosMain, /QUOTA2API_ENCRYPTION_KEY_FILE=/)
  assert.doesNotMatch(fnosMain, /pkill -f/)

  const fnosWizard = JSON.parse(fs.readFileSync(path.resolve(root, 'packaging/fnos/wizard/install'), 'utf8'))
  const wizardItems = fnosWizard.flatMap((step: { items?: any[] }) => step.items || [])
  const pwField = wizardItems.find((item: any) => item.field === 'wizard_web_password')
  assert.ok(pwField && Array.isArray(pwField.rules) && pwField.rules.some((r: any) => r.required === true))
  const apiKeyField = wizardItems.find((item: any) => item.field === 'wizard_initial_api_key')
  assert.ok(apiKeyField)

  const fnosInstallCb = fs.readFileSync(path.resolve(root, 'packaging/fnos/cmd/install_callback'), 'utf8')
  assert.match(fnosInstallCb, /\.initial-api-key/)
  assert.match(fnosInstallCb, /chmod 600 "\$\{DATA_DIR\}\/\.initial-api-key"/)
})
