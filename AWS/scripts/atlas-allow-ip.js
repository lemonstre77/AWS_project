#!/usr/bin/env node

require('dotenv').config();

const ATLAS_PUBLIC_KEY = process.env.ATLAS_PUBLIC_KEY;
const ATLAS_PRIVATE_KEY = process.env.ATLAS_PRIVATE_KEY;
const ATLAS_PROJECT_ID = process.env.ATLAS_PROJECT_ID;
const ATLAS_IP_COMMENT = process.env.ATLAS_IP_COMMENT || 'Auto-added from dev script';

async function getPublicIp() {
    const providers = [
        'https://api.ipify.org?format=json',
        'https://ifconfig.co/json',
    ];

    for (const url of providers) {
        try {
            const response = await fetch(url, {
                method: 'GET',
                headers: { Accept: 'application/json' },
            });

            if (!response.ok) {
                continue;
            }

            const data = await response.json();
            const ip = data.ip || data.ip_address;
            if (ip) {
                return String(ip).trim();
            }
        } catch (_error) {}
    }

    throw new Error('Unable to detect public IP from providers');
}

function validateEnv() {
    const missing = [];
    if (!ATLAS_PUBLIC_KEY) missing.push('ATLAS_PUBLIC_KEY');
    if (!ATLAS_PRIVATE_KEY) missing.push('ATLAS_PRIVATE_KEY');
    if (!ATLAS_PROJECT_ID) missing.push('ATLAS_PROJECT_ID');

    if (missing.length > 0) {
        throw new Error(`Missing env variables: ${missing.join(', ')}`);
    }
}

async function addIpToAtlas(ipAddress) {
    const { default: DigestFetch } = await
    import ('digest-fetch');
    const client = new DigestFetch(ATLAS_PUBLIC_KEY, ATLAS_PRIVATE_KEY);
    const endpoint = `https://cloud.mongodb.com/api/atlas/v1.0/groups/${ATLAS_PROJECT_ID}/accessList`;

    const response = await client.fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify([{
            ipAddress,
            comment: `${ATLAS_IP_COMMENT} (${new Date().toISOString()})`,
        }, ]),
    });

    if (response.ok) {
        return { status: 'added' };
    }

    const text = await response.text();
    const duplicate = response.status === 409 || /already exists|duplicate/i.test(text);

    if (duplicate) {
        return { status: 'exists' };
    }

    throw new Error(`Atlas API error ${response.status}: ${text}`);
}

async function main() {
    try {
        validateEnv();
        const publicIp = await getPublicIp();
        console.log(`Detected public IP: ${publicIp}`);

        const result = await addIpToAtlas(publicIp);

        if (result.status === 'exists') {
            console.log('IP already in Atlas access list.');
        } else {
            console.log('IP added to Atlas access list.');
        }

        console.log('Atlas network access is ready.');
    } catch (error) {
        console.error('Failed to update Atlas access list.');
        console.error(error.message);
        process.exit(1);
    }
}

main();