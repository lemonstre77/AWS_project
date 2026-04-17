#!/usr/bin/env node

require('dotenv').config();

const { spawnSync } = require('child_process');
const path = require('path');

function isEnabled(value, defaultValue) {
    if (value === undefined || value === null || value === '') {
        return defaultValue;
    }
    return String(value).toLowerCase() === 'true';
}

function canRunAtlasAllowIp() {
    return Boolean(process.env.ATLAS_PUBLIC_KEY && process.env.ATLAS_PRIVATE_KEY && process.env.ATLAS_PROJECT_ID);
}

function tryAtlasAllowIp() {
    const enabled = isEnabled(process.env.ATLAS_AUTO_ALLOW_IP, process.env.NODE_ENV === 'production');
    if (!enabled) {
        console.log('[start-with-atlas] ATLAS_AUTO_ALLOW_IP disabled, skipping.');
        return;
    }

    if (!canRunAtlasAllowIp()) {
        console.log('[start-with-atlas] Atlas credentials missing, skipping allow-ip step.');
        return;
    }

    console.log('[start-with-atlas] Running Atlas allow-ip step...');
    const result = spawnSync(process.execPath, [path.join(__dirname, 'atlas-allow-ip.js')], {
        stdio: 'inherit',
        env: process.env,
    });

    if (result.error || result.status !== 0) {
        console.warn('[start-with-atlas] Atlas allow-ip failed, continuing app startup.');
    }
}

tryAtlasAllowIp();

require(path.join(__dirname, '..', 'src', 'app.js'));