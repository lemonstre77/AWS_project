const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const certDir = path.join(__dirname, 'cert');
const certPath = path.join(certDir, 'server.cert');
const keyPath = path.join(certDir, 'server.key');

console.log('🔐 Generating SSL certificates for HTTPS...\n');

if (!fs.existsSync(certDir)) {
    fs.mkdirSync(certDir, { recursive: true });
}

const opensslCandidates = [
    'openssl',
    'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
    'C:\\Program Files\\OpenSSL-Win64\\bin\\openssl.exe',
    'C:\\Program Files (x86)\\OpenSSL-Win32\\bin\\openssl.exe',
];

function isValidPem(filePath, beginMarker) {
    if (!fs.existsSync(filePath)) {
        return false;
    }
    const content = fs.readFileSync(filePath, 'utf8');
    return content.includes(beginMarker);
}

function tryGenerate(opensslPath) {
    return spawnSync(
        opensslPath, [
            'req',
            '-x509',
            '-newkey',
            'rsa:2048',
            '-keyout',
            keyPath,
            '-out',
            certPath,
            '-days',
            '365',
            '-nodes',
            '-subj',
            '/C=FR/ST=State/L=City/O=PostitApp/CN=localhost',
            '-addext',
            'subjectAltName=DNS:localhost,IP:127.0.0.1',
        ], { encoding: 'utf8' },
    );
}

let lastError = '';
let generated = false;

for (const candidate of opensslCandidates) {
    const result = tryGenerate(candidate);

    if (result.error) {
        lastError = result.error.message;
        continue;
    }

    if (result.status !== 0) {
        lastError = result.stderr || `OpenSSL exited with status ${result.status}`;
        continue;
    }

    if (isValidPem(certPath, '-----BEGIN CERTIFICATE-----') && isValidPem(keyPath, '-----BEGIN')) {
        generated = true;
        break;
    }

    lastError = 'Generated files are not valid PEM files';
}

if (!generated) {
    console.error('❌ Failed to generate valid SSL certificates.');
    console.error(lastError);
    process.exit(1);
}

const certSize = fs.statSync(certPath).size;
const keySize = fs.statSync(keyPath).size;

console.log('✅ SSL certificates generated successfully!\n');
console.log(`📁 Cert: ${certSize} bytes`);
console.log(`🔑 Key: ${keySize} bytes\n`);
console.log('🚀 Now run: npm start\n');