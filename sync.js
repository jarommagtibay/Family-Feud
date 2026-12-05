// Vercel Serverless Function: HTTPS (port 443) state & buzzer relay backed by Upstash/Vercel Redis.
// Automatically activates when KV_REST_API_URL/TOKEN or UPSTASH_REDIS_REST_URL/TOKEN env vars exist.

function redisConfig() {
    var url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
    var token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
    return url && token ? { url: url.replace(/\/+$/, ''), token: token } : null;
}

async function pipeline(cfg, cmds) {
    var res = await fetch(cfg.url + '/pipeline', {
        method: 'POST',
        headers: {
            Authorization: 'Bearer ' + cfg.token,
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(cmds)
    });
    if (!res.ok) throw new Error('Redis error ' + res.status);
    return res.json();
}

function cleanId(s, max) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, max || 48) || 'default';
}

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    var cfg = redisConfig();
    if (!cfg) {
        res.status(200).json({ configured: false });
        return;
    }

    try {
        if (req.method === 'GET') {
            var q = req.query || {};
            var room = cleanId(q.room, 48);
            var role = q.role === 'host' ? 'host' : 'player';
            var stateKey = 'ff5:' + room + ':state';
            var toHostKey = 'ff5:' + room + ':tohost';

            if (role === 'host') {
                var out = await pipeline(cfg, [
                    ['LRANGE', toHostKey, 0, -1],
                    ['DEL', toHostKey]
                ]);
                var rawList = (out[0] && Array.isArray(out[0].result)) ? out[0].result : [];
                var msgs = [];
                for (var i = 0; i < rawList.length; i++) {
                    try { msgs.push(JSON.parse(rawList[i])); } catch (e) { }
                }
                res.status(200).json({ configured: true, msgs: msgs });
                return;
            }

            var pid = cleanId(q.pid, 48);
            var pKey = 'ff5:' + room + ':p:' + pid;
            var pout = await pipeline(cfg, [
                ['GET', stateKey],
                ['LRANGE', pKey, 0, -1],
                ['DEL', pKey]
            ]);
            var state = null;
            if (pout[0] && pout[0].result) {
                try { state = JSON.parse(pout[0].result); } catch (e) { }
            }
            var pRaw = (pout[1] && Array.isArray(pout[1].result)) ? pout[1].result : [];
            var pMsgs = [];
            for (var j = 0; j < pRaw.length; j++) {
                try { pMsgs.push(JSON.parse(pRaw[j])); } catch (e) { }
            }
            res.status(200).json({ configured: true, state: state, msgs: pMsgs });
            return;
        }

        if (req.method === 'POST') {
            var body = req.body;
            if (typeof body === 'string') {
                try { body = JSON.parse(body); } catch (e) { body = {}; }
            }
            body = body || {};
            var r = cleanId(body.room, 48);
            var act = body.action;

            if (act === 'bcast' && body.state) {
                await pipeline(cfg, [
                    ['SET', 'ff5:' + r + ':state', JSON.stringify(body.state), 'EX', 14400]
                ]);
                res.status(200).json({ ok: true });
                return;
            }

            if (act === 'reply' && body.to && body.msg) {
                var pk = 'ff5:' + r + ':p:' + cleanId(body.to, 48);
                await pipeline(cfg, [
                    ['RPUSH', pk, JSON.stringify(body.msg)],
                    ['EX', pk, 300]
                ]);
                res.status(200).json({ ok: true });
                return;
            }

            if (act === 'tohost' && body.msg) {
                var hk = 'ff5:' + r + ':tohost';
                await pipeline(cfg, [
                    ['RPUSH', hk, JSON.stringify(body.msg)],
                    ['EX', hk, 300]
                ]);
                res.status(200).json({ ok: true });
                return;
            }

            res.status(400).json({ ok: false });
            return;
        }

        res.status(405).json({ ok: false });
    } catch (err) {
        res.status(500).json({ configured: true, error: 'sync_failed' });
    }
};
