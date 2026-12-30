const { createHash, randomUUID } = require('node:crypto');
const { client } = require('../config/redis');
const { SEARCH_TTL_SECONDS } = require('../config/server-config');

const metrics = { hits: 0, misses: 0, errors: 0 };
const generation = 'flights:v1:generation';

async function invalidate() {
    if (!client) return;
    try {
        await client.set(generation, randomUUID());
    } catch {
        metrics.errors++;
    }
}

async function search(params, load) {
    if (!client || process.env.SEARCH_CACHE_ENABLED === 'false') return load();
    const digest = createHash('sha256').update(JSON.stringify(params)).digest('hex');
    // 256 fixed slots. Compare the full digest so collisions only cause misses.
    const slot = 'flights:v1:search:' + digest.slice(0, 2);
    let version;
    try {
        const [current, raw] = await client.mget(generation, slot);
        version = current;
        const entry = raw && JSON.parse(raw);
        if (entry && entry.version === version && entry.digest === digest) {
            metrics.hits++;
            return entry.data;
        }
    } catch {
        metrics.errors++;
        return load();
    }
    metrics.misses++;
    const data = await load();
    try {
        // A concurrent invalidation makes this snapshot ineligible on the next read.
        await client.set(slot, JSON.stringify({ digest, version, data }), 'EX', SEARCH_TTL_SECONDS);
    } catch {
        metrics.errors++;
    }
    return data;
}

module.exports = { search, invalidate, metrics };
