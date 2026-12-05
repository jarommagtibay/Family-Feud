(function () {
    'use strict';

    var CONFIG = window.FF_DATA.CONFIG;
    var RULES = window.FF_DATA.RULES;
    var PARTS = window.FF_DATA.PARTS;

    var N = 5;
    var COLORS = ['#ff5fa2', '#ff9f1c', '#9be15d', '#29d3e0', '#b58cff'];
    var KEY = 'ff5.state', PINS_KEY = 'ff5.pins', BUZZ = 'ff5.buzz', JOIN = 'ff5.join', JRES = 'ff5.jres', MUTE = 'ff5.mute';

    var qs = new URLSearchParams(location.search || '');
    var baseRoom = (CONFIG.roomId || 'asean-feud-2026').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || 'asean-feud-2026';
    var roomParam = (qs.get('room') || baseRoom).toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 24) || baseRoom;
    var HOST_PEER_ID = 'ff5-' + roomParam;

    var hashRole = (location.hash || '').replace('#', '').toLowerCase();
    var gm = /^g([1-5])$/.exec(hashRole);
    var role = hashRole === 'host' ? 'host' : ((hashRole === 'player' || hashRole === 'players' || gm) ? 'player' : 'picker');
    var preGroup = gm ? Number(gm[1]) - 1 : -1;
    window.addEventListener('hashchange', function () { location.reload(); });
    document.title = role === 'host' ? 'Five-Way Feud: Host' : (role === 'player' ? 'Five-Way Feud: Players' : 'Five-Way Feud');

    var root = document.getElementById('root');
    var toastEl = document.getElementById('toast');

    var store = {
        get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
        set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { } }
    };
    var sess = {
        get: function (k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
        set: function (k, v) { try { sessionStorage.setItem(k, v); } catch (e) { } },
        del: function (k) { try { sessionStorage.removeItem(k); } catch (e) { } }
    };

    function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
    function esc(s) {
        return String(s).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }
    var toastTimer = null;
    function showLocalToast(text, kind) {
        if (!text) return;
        toastEl.textContent = text;
        toastEl.className = 'toast show ' + (kind || 'info');
        toastEl.style.setProperty('--tc', '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
    }

    /* ---- landing screen: Who are you? (Host / Players buttons only) ---- */
    if (role === 'picker') {
        root.innerHTML = '<div class="app"><header class="top"><div class="brand">Five-Way Feud</div></header><main><section class="hero">' +
            '<h1>Who are you?</h1>' +
            '<div class="role-picks">' +
            '<button type="button" class="btn primary pick" data-go="host">Host</button>' +
            '<button type="button" class="btn pick" data-go="player">Players</button>' +
            '</div></section></main></div>';
        root.addEventListener('click', function (e) {
            var b = e.target.closest('[data-go]');
            if (!b) return;
            location.hash = '#' + b.dataset.go;
        });
        return;
    }

    var muted = store.get(MUTE) === '1';
    var keyOn = false;        // host: show answer key on hidden tiles
    var dockHidden = false;   // host: hide the control dock for a clean projector view
    var showSetupPins = false; // host: reveal/mask group PINs in setup
    var hist = [];            // host: undo history

    /* ---- host auth & group PINs ---- */
    var hostAuthed = role === 'host' && sess.get('ff5.hostAuth') === '1';
    var hostAuthErr = '';
    var hostPins = CONFIG.groupPins.slice();
    if (role === 'host') {
        try {
            var savedPins = JSON.parse(store.get(PINS_KEY) || 'null');
            if (Array.isArray(savedPins) && savedPins.length === N) hostPins = savedPins.map(String);
        } catch (e) { }
    }
    function savePins() { store.set(PINS_KEY, JSON.stringify(hostPins)); }

    /* ---- player join & session state ---- */
    var myPlayerId = sess.get('ff5.pid');
    if (!myPlayerId) { myPlayerId = uid(); sess.set('ff5.pid', myPlayerId); }
    var savedPlayer = null;
    if (role === 'player') {
        try { savedPlayer = JSON.parse(sess.get('ff5.player') || 'null'); } catch (e) { }
    }
    var me = savedPlayer && typeof savedPlayer.g === 'number' ? savedPlayer.g : preGroup;
    var myName = savedPlayer && savedPlayer.name ? String(savedPlayer.name) : '';
    var myPin = savedPlayer && savedPlayer.pin ? String(savedPlayer.pin) : '';
    var joined = false;
    var joinBusy = false;
    var pendingJoin = false;
    var currentJoinId = '';
    var joinErr = '';
    var joinTimer = null;
    var lobbyNames = CONFIG.groupNames.slice();
    var lobbyCounts = [0, 0, 0, 0, 0];

    /* ---- host live roster (up to 10 members per group) ---- */
    var roster = [[], [], [], [], []];
    function memberCounts() {
        return roster.map(function (list) { return list.length; });
    }

    /* ---------------- state ---------------- */
    function newState(names) {
        return {
            v: role === 'host' ? Date.now() : 0, stage: 'lobby', part: -1,
            names: (names || CONFIG.groupNames).slice(),
            counts: [0, 0, 0, 0, 0],
            scores: [0, 0, 0, 0, 0], roundPts: [0, 0, 0, 0, 0],
            revealed: [], revealedBy: [], strikes: [0, 0, 0, 0, 0],
            turn: null, turnPlayer: '', failer: null, stealFailed: [], steal: false,
            timerEnd: 0, timerTotal: 0, timerPaused: false, timerRemain: 0, timerExpired: false,
            finalShown: 0, ev: null
        };
    }
    var state = newState();
    if (role === 'host') {
        (function load() {
            var raw = store.get(KEY);
            if (!raw) return;
            try {
                var s = JSON.parse(raw);
                if (s && Array.isArray(s.names) && s.part < PARTS.length) {
                    state = s;
                    state.ev = null;
                    if (typeof state.turnPlayer !== 'string') state.turnPlayer = '';
                    if (!Array.isArray(state.counts)) state.counts = [0, 0, 0, 0, 0];
                    if (state.timerEnd && !state.timerPaused) state.timerEnd = Date.now() + state.timerTotal * 1000;
                }
            } catch (e) { }
        })();
    }

    var pendingResume = role === 'host' && state.stage !== 'lobby';
    var setupOpen = role === 'host' && !pendingResume && state.stage === 'lobby';
    function part() { return PARTS[state.part]; }
    function nm(g) { return (state.names[g] || ('Group ' + (g + 1))); }
    function alive(g) { return state.strikes[g] < CONFIG.maxStrikes; }
    function allGroups() { return [0, 1, 2, 3, 4]; }
    function stealEligible() {
        return allGroups().filter(function (g) {
            return g !== state.failer && alive(g) && state.stealFailed.indexOf(g) < 0;
        });
    }
    function canBuzz(g) {
        if (g < 0 || g >= N) return false;
        if (state.stage === 'buzz') return alive(g);
        if (state.stage === 'steal') return stealEligible().indexOf(g) >= 0;
        return false;
    }
    function nextAlive(from) {
        for (var k = 1; k <= N; k++) {
            var g = (from + k) % N;
            if (alive(g)) return g;
        }
        return null;
    }

    /* ---------------- sound ---------------- */
    var ac = null;
    function beep(kind) {
        if (muted) return;
        var seqs = {
            buzz: [[880, 0.14, 'square']],
            steal: [[520, 0.1, 'square'], [780, 0.14, 'square']],
            open: [[600, 0.1, 'triangle'], [900, 0.16, 'triangle']],
            correct: [[660, 0.12, 'triangle'], [990, 0.24, 'triangle']],
            wrong: [[170, 0.5, 'sawtooth']],
            win: [[523, 0.14, 'triangle'], [659, 0.14, 'triangle'], [784, 0.14, 'triangle'], [1046, 0.4, 'triangle']]
        };
        var seq = seqs[kind];
        if (!seq) return;
        try {
            ac = ac || new (window.AudioContext || window.webkitAudioContext)();
            var t = ac.currentTime;
            seq.forEach(function (n) {
                var o = ac.createOscillator(), g = ac.createGain();
                o.type = n[2]; o.frequency.value = n[0];
                g.gain.setValueAtTime(0.14, t);
                g.gain.exponentialRampToValueAtTime(0.001, t + n[1]);
                o.connect(g); g.connect(ac.destination);
                o.start(t); o.stop(t + n[1]);
                t += n[1] * 0.9;
            });
        } catch (e) { }
    }

    /* ---------------- toast + events ---------------- */
    var lastEv = state.ev ? state.ev.id : null;
    function handleEvent() {
        var ev = state.ev;
        if (!ev || ev.id === lastEv) return;
        lastEv = ev.id;
        beep(ev.kind);
        if (!ev.text) return;
        toastEl.textContent = ev.text;
        toastEl.className = 'toast show ' + ev.kind;
        toastEl.style.setProperty('--tc', ev.g >= 0 && ev.kind !== 'wrong' ? COLORS[ev.g] : '');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 2200);
    }

    /* ---------------- messaging (HTTPS /api/sync + multi-broker MQTT + PeerJS + BroadcastChannel) ---------------- */
    var bc = ('BroadcastChannel' in window) ? new BroadcastChannel('ff5') : null;
    var seen = {};
    var seenJoin = {};
    var peer = null;
    var peerReady = false;
    var peerErrText = '';
    var hostConns = {};    // host: peerId -> DataConnection
    var playerConn = null; // player: DataConnection to host

    var apiReady = false;
    var apiDisabled = false;
    var apiPollTimer = null;
    var apiBusy = false;

    function apiPost(payload) {
        if (apiDisabled || location.protocol === 'file:') return;
        try {
            fetch('/api/sync', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                keepalive: true
            }).catch(function () { });
        } catch (e) { }
    }

    var MQTT_BROKERS = [
        'wss://broker.emqx.io:8084/mqtt',
        'wss://broker.hivemq.com:8884/mqtt',
        'wss://test.mosquitto.org:8081/mqtt'
    ];
    var MQTT_BASE = 'ff5/' + HOST_PEER_ID;
    var T_TOHOST = MQTT_BASE + '/tohost';
    var T_BCAST = MQTT_BASE + '/bcast';
    var T_TOPLAYER = MQTT_BASE + '/p/';
    var mqttConns = [];

    function isMqttReady() {
        for (var i = 0; i < mqttConns.length; i++) {
            if (mqttConns[i] && mqttConns[i].ready) return true;
        }
        return false;
    }

    function mqttPublish(topic, obj) {
        var sent = false;
        var raw = JSON.stringify(obj);
        for (var i = 0; i < mqttConns.length; i++) {
            var entry = mqttConns[i];
            if (entry && entry.ready && entry.client) {
                try {
                    entry.client.publish(topic, raw, { qos: 0, retain: false });
                    sent = true;
                } catch (e) { }
            }
        }
        return sent;
    }

    function publicState() {
        state.counts = memberCounts();
        return state;
    }

    function sendToAllPlayers(msg) {
        Object.keys(hostConns).forEach(function (pid) {
            var c = hostConns[pid];
            if (c && c.open) {
                try { c.send(msg); } catch (e) { }
            }
        });
        mqttPublish(T_BCAST, msg);
    }

    function broadcast() {
        if (role !== 'host' || !hostAuthed) return;
        var ps = publicState();
        store.set(KEY, JSON.stringify(ps));
        var msg = { t: 'state', s: ps };
        if (bc) bc.postMessage(msg);
        sendToAllPlayers(msg);
        if (apiReady) apiPost({ room: roomParam, action: 'bcast', state: ps });
    }

    function sendToHost(msg, localKey) {
        var sent = false;
        if (apiReady) {
            apiPost({ room: roomParam, action: 'tohost', msg: msg });
            sent = true;
        }
        if (mqttPublish(T_TOHOST, msg)) sent = true;
        if (playerConn && playerConn.open) {
            try { playerConn.send(msg); sent = true; } catch (e) { }
        }
        if (bc) bc.postMessage(msg);
        if (localKey) store.set(localKey, JSON.stringify(msg));
        return sent || !!bc;
    }

    function sendBuzz(g) {
        var m = { t: 'buzz', g: g, name: myName, playerId: myPlayerId, id: uid() };
        sendToHost(m, BUZZ);
    }

    function pruneRoster() {
        var now = Date.now(), changed = false;
        for (var g = 0; g < N; g++) {
            var before = roster[g].length;
            roster[g] = roster[g].filter(function (p) {
                var connOpen = p.peerId && hostConns[p.peerId] && hostConns[p.peerId].open;
                return connOpen || (now - p.lastSeen < 35000);
            });
            if (roster[g].length !== before) changed = true;
        }
        if (changed) {
            state.counts = memberCounts();
            sendToAllPlayers({ t: 'hello', names: state.names, counts: state.counts });
            if (bc) bc.postMessage({ t: 'hello', names: state.names, counts: state.counts });
            renderSetupSafe();
        }
    }

    function handleJoinRequest(m, reply) {
        var jid = m.id ? String(m.id) : '';
        if (jid && seenJoin[jid]) {
            reply(seenJoin[jid]);
            return;
        }
        var g = Number(m.g);
        var name = String(m.name || '').trim().slice(0, 24);
        var pin = String(m.pin || '').trim();
        var pid = String(m.playerId || '').trim() || uid();
        function respond(res) {
            if (jid) res.joinId = jid;
            if (jid) seenJoin[jid] = res;
            reply(res);
        }
        if (isNaN(g) || g < 0 || g >= N) {
            respond({ t: 'join_res', to: pid, ok: false, msg: 'Please choose a group.' });
            return;
        }
        if (!name) {
            respond({ t: 'join_res', to: pid, ok: false, msg: 'Please enter your name.' });
            return;
        }
        if (pin.toLowerCase() !== String(hostPins[g] || '').trim().toLowerCase()) {
            respond({ t: 'join_res', to: pid, ok: false, msg: 'Wrong PIN for ' + nm(g) + '.' });
            return;
        }
        pruneRoster();
        // Remove existing entry for same playerId (if rejoining or switching groups)
        for (var i = 0; i < N; i++) {
            roster[i] = roster[i].filter(function (p) { return p.id !== pid; });
        }
        if (roster[g].length >= CONFIG.maxMembersPerGroup) {
            respond({ t: 'join_res', to: pid, ok: false, msg: nm(g) + ' is full (' + CONFIG.maxMembersPerGroup + '/' + CONFIG.maxMembersPerGroup + ' members).' });
            return;
        }
        roster[g].push({ id: pid, name: name, lastSeen: Date.now(), peerId: m._peerId || '' });
        var ps = publicState();
        respond({ t: 'join_res', to: pid, ok: true, s: ps });
        broadcast();
        renderSetupSafe();
    }

    function handlePlayerLeave(m) {
        var pid = String(m.playerId || '');
        if (!pid) return;
        for (var i = 0; i < N; i++) {
            roster[i] = roster[i].filter(function (p) { return p.id !== pid; });
        }
        broadcast();
        renderSetupSafe();
    }

    function handleHeartbeat(m) {
        var pid = String(m.playerId || '');
        if (!pid) return;
        for (var i = 0; i < N; i++) {
            for (var j = 0; j < roster[i].length; j++) {
                if (roster[i][j].id === pid) {
                    roster[i][j].lastSeen = Date.now();
                    if (m._peerId) roster[i][j].peerId = m._peerId;
                }
            }
        }
    }

    function updateJoinButtonsInPlace() {
        var btns = document.querySelectorAll('#playerJoinForm [data-act="pick-g"]');
        if (!btns.length) return false;
        for (var i = 0; i < btns.length; i++) {
            var g = Number(btns[i].dataset.g);
            var gName = lobbyNames[g] || ('Group ' + (g + 1));
            var cnt = lobbyCounts[g] || 0;
            btns[i].innerHTML = esc(gName) + '<small>' + cnt + '/' + CONFIG.maxMembersPerGroup + '</small>';
        }
        return true;
    }

    function renderSetupSafe() {
        var actEl = document.activeElement;
        if (role === 'host' && setupOpen && actEl && actEl.matches && actEl.matches('input[data-name],input[data-pin]')) {
            for (var g = 0; g < N; g++) {
                var list = roster[g] || [];
                var cntEl = document.querySelector('[data-mcount="' + g + '"]');
                if (cntEl) cntEl.textContent = list.length + '/' + CONFIG.maxMembersPerGroup;
            }
            updateConn();
            return;
        }
        render();
    }

    function kickMember(pid) {
        if (!pid) return;
        for (var g = 0; g < N; g++) {
            roster[g] = roster[g].filter(function (p) { return p.id !== pid; });
        }
        sendToAllPlayers({ t: 'kicked', to: pid });
        if (apiReady) apiPost({ room: roomParam, action: 'reply', to: pid, msg: { t: 'kicked', to: pid } });
        if (bc) bc.postMessage({ t: 'kicked', to: pid });
        broadcast();
        render();
    }

    function updateNetBadgeInPlace() {
        var el = document.querySelector('.top .net-pill');
        if (!el) return false;
        var html = netBadgeHtml();
        if (!html) return false;
        var tmp = document.createElement('div');
        tmp.innerHTML = html;
        if (tmp.firstChild) el.replaceWith(tmp.firstChild);
        return true;
    }

    function safeRenderStatus() {
        var actEl = document.activeElement;
        if (actEl && actEl.matches && actEl.matches('input,textarea,select')) {
            updateNetBadgeInPlace();
            if (role === 'player' && !joined) updateJoinButtonsInPlace();
            return;
        }
        render();
    }

    function onHostMsg(m, reply) {
        if (!m || role !== 'host' || !hostAuthed) return;
        if (m.t === 'ping_hello') {
            reply({ t: 'hello', names: state.names, counts: memberCounts() });
        } else if (m.t === 'join') {
            handleJoinRequest(m, reply);
        } else if (m.t === 'leave') {
            handlePlayerLeave(m);
        } else if (m.t === 'hb') {
            handleHeartbeat(m);
        } else if (m.t === 'buzz') {
            if (seen[m.id]) return;
            seen[m.id] = true;
            handleBuzz(Number(m.g), m.name);
        }
    }

    function onPlayerMsg(m) {
        if (!m || role !== 'player') return;
        if (m.t === 'hello') {
            if (Array.isArray(m.names)) lobbyNames = m.names;
            if (Array.isArray(m.counts)) lobbyCounts = m.counts;
            if (!joined && !updateJoinButtonsInPlace()) safeRenderStatus();
        } else if (m.t === 'join_res') {
            if (m.to && m.to !== myPlayerId) return;
            if (m.joinId && currentJoinId && m.joinId !== currentJoinId) return;
            if (joined && m.ok) return;
            clearTimeout(joinTimer);
            joinBusy = false;
            pendingJoin = false;
            if (m.ok) {
                joined = true;
                joinErr = '';
                sess.set('ff5.player', JSON.stringify({ g: me, name: myName, pin: myPin }));
                if (m.s) {
                    state = m.s;
                    if (Array.isArray(state.names)) lobbyNames = state.names;
                    if (Array.isArray(state.counts)) lobbyCounts = state.counts;
                }
                afterState();
            } else {
                joined = false;
                joinErr = m.msg || 'Could not join.';
                sess.del('ff5.player');
                render();
            }
        } else if (m.t === 'kicked') {
            if (m.to && m.to !== myPlayerId) return;
            joined = false;
            pendingJoin = false;
            joinErr = 'You were removed from the group by the host.';
            sess.del('ff5.player');
            render();
        } else if (m.t === 'state') {
            if (m.s) {
                if (Array.isArray(m.s.names)) lobbyNames = m.s.names;
                if (Array.isArray(m.s.counts)) lobbyCounts = m.s.counts;
                if (joined && m.s.v > state.v) {
                    state = m.s;
                    afterState();
                } else if (!joined && !updateJoinButtonsInPlace()) {
                    safeRenderStatus();
                }
            }
        }
    }

    function localReply(msg) {
        if (bc) bc.postMessage(msg);
        if (msg.t === 'join_res') store.set(JRES, JSON.stringify(msg));
    }

    if (bc) {
        bc.onmessage = function (e) {
            if (role === 'host') onHostMsg(e.data, localReply);
            else if (role === 'player') onPlayerMsg(e.data);
        };
    }
    window.addEventListener('storage', function (e) {
        try {
            if (!e.newValue) return;
            var data = JSON.parse(e.newValue);
            if (role === 'player') {
                if (e.key === KEY) onPlayerMsg({ t: 'state', s: data });
                else if (e.key === JRES) onPlayerMsg(data);
            } else if (role === 'host') {
                if (e.key === BUZZ || e.key === JOIN) onHostMsg(data, localReply);
            }
        } catch (err) { }
    });

    function pollApi() {
        if (apiDisabled || apiBusy || location.protocol === 'file:') return;
        if (role === 'host' && !hostAuthed) return;
        apiBusy = true;
        var url = '/api/sync?room=' + encodeURIComponent(roomParam) + '&role=' + role + (role === 'player' ? '&pid=' + encodeURIComponent(myPlayerId) : '');
        fetch(url, { cache: 'no-store' })
            .then(function (r) {
                if (!r.ok) {
                    if (r.status === 404) { apiDisabled = true; clearInterval(apiPollTimer); }
                    return null;
                }
                return r.json();
            })
            .then(function (d) {
                apiBusy = false;
                if (!d) return;
                if (d.configured === false) {
                    apiDisabled = true;
                    clearInterval(apiPollTimer);
                    return;
                }
                var wasReady = apiReady;
                apiReady = true;
                if (!wasReady) {
                    if (role === 'host') {
                        apiPost({ room: roomParam, action: 'bcast', state: publicState() });
                    } else if (role === 'player' && (pendingJoin || (savedPlayer && !joined)) && me >= 0 && myName && myPin) {
                        flushJoin();
                    }
                    safeRenderStatus();
                }
                if (role === 'host' && Array.isArray(d.msgs)) {
                    d.msgs.forEach(function (m) {
                        onHostMsg(m, function (res) {
                            var target = res.to || (m && m.playerId) || '';
                            if (target) apiPost({ room: roomParam, action: 'reply', to: target, msg: res });
                        });
                    });
                } else if (role === 'player') {
                    if (d.state) onPlayerMsg({ t: 'state', s: d.state });
                    if (Array.isArray(d.msgs)) d.msgs.forEach(onPlayerMsg);
                }
            })
            .catch(function () { apiBusy = false; });
    }

    function startApiSync() {
        if (apiDisabled || apiPollTimer || location.protocol === 'file:') return;
        if (role === 'host' && !hostAuthed) return;
        pollApi();
        apiPollTimer = setInterval(pollApi, role === 'host' ? 650 : 1200);
    }

    function startMqtt() {
        if (typeof mqtt === 'undefined' || mqttConns.length > 0) return;
        if (role === 'host' && !hostAuthed) return;

        MQTT_BROKERS.forEach(function (url) {
            var entry = { url: url, client: null, ready: false };
            mqttConns.push(entry);
            try {
                entry.client = mqtt.connect(url, {
                    clientId: 'ff5-' + (role === 'host' ? 'h-' : 'p-') + uid(),
                    clean: true,
                    reconnectPeriod: 4000,
                    connectTimeout: 6000,
                    keepalive: 25
                });
            } catch (e) {
                return;
            }
            entry.client.on('connect', function () {
                entry.ready = true;
                if (role === 'host') {
                    entry.client.subscribe(T_TOHOST);
                    try {
                        entry.client.publish(T_BCAST, JSON.stringify({ t: 'hello', names: state.names, counts: memberCounts() }));
                        entry.client.publish(T_BCAST, JSON.stringify({ t: 'state', s: publicState() }));
                    } catch (e) { }
                } else if (role === 'player') {
                    entry.client.subscribe(T_BCAST);
                    entry.client.subscribe(T_TOPLAYER + myPlayerId);
                    try {
                        entry.client.publish(T_TOHOST, JSON.stringify({ t: 'ping_hello', playerId: myPlayerId }));
                    } catch (e) { }
                    if ((pendingJoin || (savedPlayer && !joined)) && me >= 0 && myName && myPin) {
                        flushJoin();
                    }
                }
                safeRenderStatus();
            });
            entry.client.on('message', function (topic, payload) {
                var data;
                try { data = JSON.parse(payload.toString()); } catch (e) { return; }
                if (role === 'host' && topic === T_TOHOST) {
                    onHostMsg(data, function (res) {
                        var target = res.to || (data && data.playerId) || '';
                        if (target) {
                            try { entry.client.publish(T_TOPLAYER + target, JSON.stringify(res)); } catch (e) { }
                        }
                    });
                } else if (role === 'player') {
                    onPlayerMsg(data);
                }
            });
            entry.client.on('close', function () { entry.ready = false; safeRenderStatus(); });
            entry.client.on('offline', function () { entry.ready = false; safeRenderStatus(); });
            entry.client.on('error', function () { entry.ready = false; });
        });
    }

    var peerCfg = {
        debug: 1,
        config: {
            iceServers: [
                { urls: 'stun:stun.l.google.com:19302' },
                { urls: 'stun:stun1.l.google.com:19302' },
                { urls: 'stun:stun2.l.google.com:19302' }
            ]
        }
    };
    var hostRetryTimer = null;
    function initHostPeer() {
        if (role !== 'host' || !hostAuthed || peer || typeof Peer === 'undefined') return;
        peerErrText = '';
        try {
            peer = new Peer(HOST_PEER_ID, peerCfg);
        } catch (e) {
            peerErrText = 'Local mode';
            return;
        }
        peer.on('open', function () {
            peerReady = true;
            peerErrText = '';
            safeRenderStatus();
        });
        peer.on('connection', function (conn) {
            hostConns[conn.peer] = conn;
            conn.on('open', function () {
                try {
                    conn.send({ t: 'hello', names: state.names, counts: memberCounts() });
                    conn.send({ t: 'state', s: publicState() });
                } catch (e) { }
            });
            conn.on('data', function (msg) {
                if (msg && typeof msg === 'object') msg._peerId = conn.peer;
                onHostMsg(msg, function (res) {
                    try { conn.send(res); } catch (e) { }
                });
            });
            conn.on('close', function () {
                delete hostConns[conn.peer];
                pruneRoster();
            });
            conn.on('error', function () {
                delete hostConns[conn.peer];
            });
        });
        peer.on('disconnected', function () {
            peerReady = false;
            try { peer.reconnect(); } catch (e) { }
        });
        peer.on('error', function (err) {
            peerReady = false;
            if (err && (err.type === 'unavailable-id' || err.type === 'network' || err.type === 'server-error' || err.type === 'socket-error')) {
                peerErrText = 'Reconnecting...';
                try { peer.destroy(); } catch (e) { }
                peer = null;
                clearTimeout(hostRetryTimer);
                hostRetryTimer = setTimeout(initHostPeer, 3000);
                safeRenderStatus();
            } else {
                peerErrText = err ? err.type : 'Sync error';
                safeRenderStatus();
            }
        });
    }

    var playerRetryTimer = null;
    var playerConnTimeout = null;
    function connectPlayerToHost() {
        if (role !== 'player' || !peer || !peerReady) return;
        if (playerConn && playerConn.open) return;
        if (playerConn) {
            try { playerConn.close(); } catch (e) { }
            playerConn = null;
        }
        clearTimeout(playerConnTimeout);
        try {
            var c = peer.connect(HOST_PEER_ID, { reliable: true });
            playerConn = c;
            playerConnTimeout = setTimeout(function () {
                if (playerConn === c && !c.open) {
                    try { c.close(); } catch (e) { }
                    playerConn = null;
                    clearTimeout(playerRetryTimer);
                    playerRetryTimer = setTimeout(connectPlayerToHost, 2500);
                }
            }, 5000);
            c.on('open', function () {
                clearTimeout(playerConnTimeout);
                peerErrText = '';
                if ((pendingJoin || (savedPlayer && !joined)) && me >= 0 && myName && myPin) {
                    flushJoin();
                }
                safeRenderStatus();
            });
            c.on('data', function (msg) { onPlayerMsg(msg); });
            c.on('close', function () {
                clearTimeout(playerConnTimeout);
                if (playerConn === c) playerConn = null;
                clearTimeout(playerRetryTimer);
                playerRetryTimer = setTimeout(connectPlayerToHost, 2500);
                safeRenderStatus();
            });
            c.on('error', function () {
                clearTimeout(playerConnTimeout);
                if (playerConn === c) playerConn = null;
                clearTimeout(playerRetryTimer);
                playerRetryTimer = setTimeout(connectPlayerToHost, 2500);
            });
        } catch (e) { }
    }

    function initPlayerPeer() {
        if (role !== 'player' || peer || typeof Peer === 'undefined') return;
        try {
            peer = new Peer(undefined, peerCfg);
        } catch (e) {
            return;
        }
        peer.on('open', function () {
            peerReady = true;
            connectPlayerToHost();
            safeRenderStatus();
        });
        peer.on('disconnected', function () {
            peerReady = false;
            try { peer.reconnect(); } catch (e) { }
        });
        peer.on('error', function (err) {
            var t = err ? err.type : '';
            if (t === 'peer-unavailable') {
                peerErrText = 'Waiting for host';
                clearTimeout(playerRetryTimer);
                playerRetryTimer = setTimeout(connectPlayerToHost, 2500);
                safeRenderStatus();
            } else if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'webrtc') {
                peerReady = false;
                try { peer.destroy(); } catch (e) { }
                peer = null;
                clearTimeout(playerRetryTimer);
                playerRetryTimer = setTimeout(initPlayerPeer, 3000);
            }
        });
    }

    window.addEventListener('beforeunload', function () {
        if (role === 'player' && joined) {
            sendToHost({ t: 'leave', playerId: myPlayerId }, '');
        }
        for (var i = 0; i < mqttConns.length; i++) {
            if (mqttConns[i] && mqttConns[i].client) {
                try { mqttConns[i].client.end(true); } catch (e) { }
            }
        }
        if (peer) { try { peer.destroy(); } catch (e) { } }
    });

    function afterState() { handleEvent(); render(); }
    function commit(ev) {
        state.ev = ev ? { id: uid(), kind: ev.kind, g: ev.g == null ? -1 : ev.g, text: ev.text || '' } : null;
        state.v = Math.max(Date.now(), state.v + 1);
        broadcast();
        afterState();
    }
    function snap() {
        hist.push(JSON.stringify(state));
        if (hist.length > 40) hist.shift();
    }

    /* ---------------- game logic (host only) ---------------- */
    function startTimer(sec) {
        state.timerTotal = sec;
        state.timerEnd = Date.now() + sec * 1000;
        state.timerPaused = false;
        state.timerRemain = 0;
        state.timerExpired = false;
    }
    function stopTimerVars() {
        state.timerEnd = 0;
        state.timerPaused = false;
        state.timerRemain = 0;
        state.timerExpired = false;
    }
    function toggleTimer() {
        if (role !== 'host' || (state.stage !== 'answer' && state.stage !== 'steal')) return;
        if (state.timerExpired) return;
        if (state.timerPaused) {
            state.timerEnd = Date.now() + Math.max(1000, state.timerRemain || state.timerTotal * 1000);
            state.timerPaused = false;
            state.timerRemain = 0;
            commit(null);
        } else if (state.timerEnd) {
            state.timerRemain = Math.max(0, state.timerEnd - Date.now());
            state.timerEnd = 0;
            state.timerPaused = true;
            commit(null);
        }
    }

    function startPart(i) {
        if (i >= PARTS.length) i = PARTS.length - 1;
        var p = PARTS[i];
        state.part = i;
        state.stage = 'explain';
        state.roundPts = [0, 0, 0, 0, 0];
        state.strikes = [0, 0, 0, 0, 0];
        state.turn = null; state.turnPlayer = ''; state.failer = null; state.stealFailed = []; state.steal = false;
        stopTimerVars(); state.finalShown = 0;
        if (p.kind === 'round') {
            state.revealed = p.answers.map(function () { return false; });
            state.revealedBy = p.answers.map(function () { return -1; });
        } else {
            state.revealed = []; state.revealedBy = [];
        }
    }

    function endRound() {
        state.revealed = state.revealed.map(function () { return true; });
        state.stage = 'roundEnd';
        state.turn = null; state.turnPlayer = ''; state.steal = false; stopTimerVars();
    }

    function reopenBuzzers() {
        if (nextAlive(0) == null) { endRound(); return; }
        state.stage = 'buzz';
        state.turn = null;
        state.turnPlayer = '';
        state.failer = null;
        state.stealFailed = [];
        state.steal = false;
        stopTimerVars();
    }

    function resumeAfterSteal() {
        reopenBuzzers();
    }

    function openSteal() {
        if (stealEligible().length === 0) { resumeAfterSteal(); return; }
        state.stage = 'steal';
        state.steal = false;
        state.turn = null;
        state.turnPlayer = '';
        startTimer(CONFIG.stealWindowSeconds);
    }

    function handleBuzz(g, playerName) {
        if (role !== 'host' || !canBuzz(g)) return;
        snap();
        var who = String(playerName || '').trim();
        state.turn = g;
        state.turnPlayer = who;
        if (state.stage === 'buzz') {
            state.steal = false; state.stage = 'answer';
            startTimer(CONFIG.answerSeconds);
            commit({ kind: 'buzz', g: g, text: nm(g) + (who ? ' \u2014 ' + who : '') + ' buzzed first!' });
        } else {
            state.steal = true; state.stage = 'answer';
            startTimer(CONFIG.stealAnswerSeconds);
            commit({ kind: 'steal', g: g, text: nm(g) + (who ? ' \u2014 ' + who : '') + ' is stealing!' });
        }
    }

    function markCorrect(i) {
        if (role !== 'host' || state.stage !== 'answer' || state.revealed[i]) return;
        snap();
        var p = part();
        var g = state.turn;
        var pts = p.answers[i][1] * p.mult;
        state.scores[g] += pts;
        state.roundPts[g] += pts;
        state.revealed[i] = true;
        state.revealedBy[i] = g;
        var text = nm(g) + ' +' + pts + '!';
        if (state.revealed.every(Boolean)) {
            state.stage = 'roundEnd'; state.turn = null; state.turnPlayer = ''; stopTimerVars(); state.steal = false;
        } else {
            reopenBuzzers();
            if (state.stage === 'buzz') text += ' Buzzers open!';
        }
        commit({ kind: 'correct', g: g, text: text });
    }

    function markWrong() {
        if (role !== 'host' || state.stage !== 'answer') return;
        snap();
        var g = state.turn;
        var whoLabel = nm(g) + (state.turnPlayer ? ' (' + state.turnPlayer + ')' : '');
        state.strikes[g] += 1;
        state.turnPlayer = '';
        stopTimerVars();
        if (!state.steal) {
            state.failer = g;
            state.stealFailed = [];
        } else {
            state.stealFailed.push(g);
            state.steal = false;
        }
        state.turn = null;
        state.stage = 'postWrong';
        commit({ kind: 'wrong', g: g, text: 'Wrong! ' + whoLabel + ' gets an \u2715!' });
    }

    function onTimerEnd() {
        state.timerEnd = 0;
        if (state.stage === 'answer') {
            state.timerPaused = false;
            state.timerRemain = 0;
            state.timerExpired = true;
            commit({ kind: 'wrong', g: state.turn, text: "Time's up! Tap an answer tile or click Wrong." });
        } else if (state.stage === 'steal') {
            snap();
            stopTimerVars();
            resumeAfterSteal();
            commit({ kind: 'info', text: state.stage === 'roundEnd' ? 'Round over!' : 'Nobody stole. Buzzers are open!' });
        }
    }

    function skipSteal() {
        if (state.stage !== 'steal' && state.stage !== 'postWrong') return;
        snap();
        stopTimerVars();
        resumeAfterSteal();
        commit({ kind: 'info', text: state.stage === 'roundEnd' ? 'Round over!' : 'Buzzers reopened!' });
    }

    function endRoundNow() {
        if (['question', 'buzz', 'answer', 'postWrong', 'steal'].indexOf(state.stage) < 0) return;
        snap();
        endRound();
        commit({ kind: 'info', text: 'Round over!' });
    }

    function primary() {
        var s = state, p = part();
        if (s.stage === 'lobby') {
            snap(); setupOpen = false; startPart(0); commit({ kind: 'open', text: 'Game on!' });
        } else if (s.stage === 'explain') {
            snap();
            if (p.kind === 'round') s.stage = 'question';
            else if (p.kind === 'final') { s.stage = 'final'; s.finalShown = 0; }
            else startPart(s.part + 1);
            commit(null);
        } else if (s.stage === 'question') {
            snap(); s.stage = 'buzz'; commit({ kind: 'open', text: 'Buzzers open!' });
        } else if (s.stage === 'postWrong') {
            snap();
            if (stealEligible().length > 0) {
                openSteal();
                commit({ kind: 'open', text: 'Steal buzzers open!' });
            } else {
                resumeAfterSteal();
                commit({ kind: 'info', text: s.stage === 'roundEnd' ? 'Round over!' : 'Buzzers reopened!' });
            }
        } else if (s.stage === 'roundEnd') {
            snap(); startPart(s.part + 1); commit(null);
        } else if (s.stage === 'final' && s.finalShown < N) {
            snap(); s.finalShown += 1;
            commit(s.finalShown === N ? { kind: 'win', text: winnerText() } : { kind: 'info', text: '' });
        }
    }

    function primaryLabel() {
        var s = state, p = part();
        if (s.stage === 'lobby') return 'Start game';
        if (s.stage === 'explain') return p.kind === 'round' ? 'Show the question' : (p.kind === 'final' ? 'Show standings' : 'Continue');
        if (s.stage === 'question') return 'Open buzzers';
        if (s.stage === 'postWrong') {
            if (stealEligible().length > 0) return 'Open Steal';
            return nextAlive(0) == null ? 'End round' : 'Reopen buzzers';
        }
        if (s.stage === 'roundEnd') return PARTS[s.part + 1] && PARTS[s.part + 1].kind === 'final' ? 'Go to final tally' : 'Next part';
        if (s.stage === 'final' && s.finalShown < N) return 'Reveal next place';
        return '';
    }

    function undo() {
        if (role !== 'host' || !hist.length) return;
        state = JSON.parse(hist.pop());
        if (state.timerEnd) state.timerEnd = Date.now() + state.timerTotal * 1000;
        commit({ kind: 'undo', text: 'Undone' });
    }

    function newGame() {
        if (!window.confirm('Start a new game? All scores will be reset.')) return;
        var names = state.names;
        state = newState(names);
        hist.length = 0;
        setupOpen = false;
        commit(null);
    }

    function adjust(g, d) {
        snap();
        state.scores[g] = Math.max(0, state.scores[g] + d);
        commit(null);
    }

    function adjustStrike(g, d) {
        if (role !== 'host' || ['question', 'buzz', 'answer', 'postWrong', 'steal', 'roundEnd'].indexOf(state.stage) < 0) return;
        var next = Math.max(0, Math.min(CONFIG.maxStrikes, state.strikes[g] + d));
        if (next === state.strikes[g]) return;
        snap();
        state.strikes[g] = next;
        if (d > 0) {
            var msg = nm(g) + ' violation! Strike ' + next + '/' + CONFIG.maxStrikes + '.';
            if (state.stage === 'answer' && state.turn === g) {
                state.turnPlayer = '';
                stopTimerVars();
                if (!state.steal) {
                    state.failer = g;
                    state.stealFailed = [];
                } else {
                    state.stealFailed.push(g);
                    state.steal = false;
                }
                state.turn = null;
                state.stage = 'postWrong';
            } else if (state.stage === 'steal' && stealEligible().length === 0) {
                stopTimerVars();
                resumeAfterSteal();
            } else if (state.stage !== 'roundEnd' && nextAlive(0) == null) {
                endRound();
            }
            commit({ kind: 'wrong', g: g, text: msg });
        } else {
            commit({ kind: 'info', g: g, text: 'Removed strike from ' + nm(g) + '.' });
        }
    }

    function randomizePins() {
        var used = {}, out = [];
        for (var g = 0; g < N; g++) {
            var p;
            do {
                p = String(Math.floor(1000 + Math.random() * 9000));
            } while (used[p]);
            used[p] = true;
            out.push(p);
        }
        hostPins = out;
        savePins();
        render();
    }

    function copyPins() {
        var lines = allGroups().map(function (g) {
            return nm(g) + ' PIN: ' + hostPins[g];
        });
        lines.push('Join link: ' + location.origin + location.pathname + (roomParam !== 'main' ? '?room=' + roomParam : ''));
        var txt = lines.join('\n');
        if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () {
                showLocalToast('Copied group PINs!', 'open');
            }, function () {
                window.prompt('Copy the group PINs:', txt);
            });
        } else {
            window.prompt('Copy the group PINs:', txt);
        }
    }

    /* ---------------- standings ---------------- */
    function standings() {
        var order = allGroups().sort(function (a, b) { return state.scores[b] - state.scores[a] || a - b; });
        var out = [], rank = 1;
        order.forEach(function (g, k) {
            if (k > 0 && state.scores[g] < state.scores[order[k - 1]]) rank = k + 1;
            out.push({ g: g, rank: rank });
        });
        return out;
    }
    function winnerText() {
        var w = standings().filter(function (r) { return r.rank === 1; });
        if (w.length === 1) return nm(w[0].g) + ' wins!';
        return 'Tie: ' + w.map(function (r) { return nm(r.g); }).join(' and ') + '!';
    }

    /* ---------------- player join action ---------------- */
    function flushJoin() {
        if (!pendingJoin && !(savedPlayer && !joined)) return;
        if (me < 0 || me >= N || !myName.trim() || !myPin.trim()) return;
        if (!currentJoinId) currentJoinId = uid();
        sendToHost({ t: 'join', id: currentJoinId, g: me, name: myName.trim().slice(0, 24), pin: myPin.trim(), playerId: myPlayerId }, JOIN);
    }

    function submitJoin() {
        if (me < 0 || me >= N) { joinErr = 'Please select your group.'; render(); return; }
        myName = myName.trim().slice(0, 24);
        myPin = myPin.trim();
        if (!myName) { joinErr = 'Please enter your name.'; render(); return; }
        if (!myPin) { joinErr = 'Please enter the PIN from your group leader.'; render(); return; }
        joinBusy = true;
        pendingJoin = true;
        currentJoinId = uid();
        joinErr = '';
        render();
        if (!isMqttReady()) startMqtt();
        if (!apiReady && !apiDisabled) startApiSync();
        if (!(playerConn && playerConn.open)) {
            if (!peer) initPlayerPeer();
            else if (peerReady) connectPlayerToHost();
        }
        flushJoin();
        clearTimeout(joinTimer);
        joinTimer = setTimeout(function () {
            if (!joined && joinBusy) {
                joinBusy = false;
                pendingJoin = false;
                joinErr = 'Could not reach the host yet. Make sure the host is online on the same link, then tap Join Game again.';
                render();
            }
        }, 10000);
    }

    /* ---------------- rendering ---------------- */
    var prev = { part: -2, rev: [] };
    var popSet = {};

    function netBadgeHtml() {
        if (role === 'host' && hostAuthed) {
            if (apiReady || isMqttReady() || peerReady) return '<span class="net-pill ok">Room online</span>';
            if (peerErrText) return '<span class="net-pill warn">' + esc(peerErrText) + '</span>';
            return '<span class="net-pill">Connecting...</span>';
        }
        if (role === 'player') {
            if (apiReady || isMqttReady() || (playerConn && playerConn.open)) return '<span class="net-pill ok">Connected</span>';
            return '<span class="net-pill warn">' + esc(peerErrText || 'Connecting...') + '</span>';
        }
        return '';
    }

    function topbar() {
        var p = part(), mid = '';
        if (p && (role === 'host' || joined)) {
            mid = '<div class="part"><span class="pt">' + esc(p.title) + '</span>' +
                (p.tag ? '<span class="tag">' + esc(p.tag) + '</span>' : '') +
                (p.kind === 'round' && p.mult > 1 ? '<span class="tag gold">Points \u00d7' + p.mult + '</span>' : '') + '</div>';
        } else {
            mid = '<div class="part"></div>';
        }
        var who = '';
        if (role === 'player' && joined && me >= 0) {
            who = '<span class="me" style="--gc:' + COLORS[me] + '">' + esc(nm(me)) + ' \u2022 ' + esc(myName) + '</span>' +
                '<button class="btn small ghost" data-act="leave">Leave</button>';
        }
        return '<header class="top"><div class="brand">Five-Way Feud</div>' + mid +
            '<div class="tools">' + netBadgeHtml() + who +
            '<button class="btn small ghost" data-act="mute">' + (muted ? 'Sound off' : 'Sound on') + '</button></div></header>';
    }

    function hostAuthScene() {
        return '<section class="hero"><h1>Host</h1>' +
            '<form class="card-box" id="hostAuthForm">' +
            '<div class="field"><label for="hostPinIn">Host PIN</label>' +
            '<input id="hostPinIn" class="txt-input" type="password" autocomplete="off" placeholder="Enter Host PIN" required></div>' +
            (hostAuthErr ? '<div class="err-msg">' + esc(hostAuthErr) + '</div>' : '') +
            '<div class="pin-actions">' +
            '<button type="button" class="btn ghost" data-act="back-picker">Back</button>' +
            '<button type="submit" class="btn primary">Continue</button>' +
            '</div></form></section>';
    }

    function playerJoinScene() {
        var gBtns = allGroups().map(function (g) {
            var gName = lobbyNames[g] || ('Group ' + (g + 1));
            var cnt = lobbyCounts[g] || 0;
            return '<button type="button" class="gpick' + (me === g ? ' sel' : '') + '" style="--gc:' + COLORS[g] + '" data-act="pick-g" data-g="' + g + '">' +
                esc(gName) + '<small>' + cnt + '/' + CONFIG.maxMembersPerGroup + '</small></button>';
        }).join('');
        return '<section class="hero"><h1>Players</h1>' +
            '<form class="card-box" id="playerJoinForm">' +
            '<div class="field"><label>Select your group</label><div class="gpick-grid">' + gBtns + '</div></div>' +
            '<div class="field"><label for="pNameIn">Your name</label>' +
            '<input id="pNameIn" class="txt-input" type="text" maxlength="24" value="' + esc(myName) + '" placeholder="Enter your name" required></div>' +
            '<div class="field"><label for="pPinIn">Group PIN</label>' +
            '<input id="pPinIn" class="txt-input" type="password" autocomplete="off" maxlength="16" value="' + esc(myPin) + '" placeholder="Enter PIN from your group leader" required></div>' +
            (joinErr ? '<div class="err-msg">' + esc(joinErr) + '</div>' : '') +
            '<div class="pin-actions">' +
            '<button type="button" class="btn ghost" data-act="back-picker">Back</button>' +
            '<button type="submit" class="btn primary"' + (joinBusy ? ' disabled' : '') + '>' + (joinBusy ? 'Joining...' : 'Join Game') + '</button>' +
            '</div></form></section>';
    }

    function resumeScene() {
        var p = part();
        var where = p ? p.title : 'the lobby';
        return '<section class="hero"><h1>Saved game found</h1><p class="lead">A game is already in progress (' + esc(where) + '). Continue it, or start fresh from the lobby?</p>' +
            '<div class="resume"><button class="btn primary" data-act="resume">Continue this game</button>' +
            '<button class="btn danger" data-act="fresh">Start a new game</button></div></section>';
    }

    function lobbyScene() {
        if (role === 'host' && setupOpen) {
            return '<section class="hero"><h1>Group PINs &amp; Setup</h1>' +
                '<p class="lead">Set or review the PINs to distribute to each group leader, then go to the rules.</p>' +
                '<div class="setup">' + allGroups().map(function (g) {
                    var list = roster[g] || [];
                    var namesStr = list.length ? list.map(function (p) { return p.name; }).join(', ') : 'No members joined yet';
                    return '<div class="setrow" style="--gc:' + COLORS[g] + ';flex-wrap:wrap">' +
                        '<i class="dot' + (list.length ? ' on' : '') + '" data-dot="' + g + '" title="' + esc(namesStr) + '"></i>' +
                        '<input type="text" maxlength="20" data-name="' + g + '" value="' + esc(state.names[g]) + '" aria-label="Name for group ' + (g + 1) + '">' +
                        '<div class="pin-row"><span class="lbl">PIN:</span>' +
                        '<input class="pin-input" type="' + (showSetupPins ? 'text' : 'password') + '" autocomplete="off" maxlength="12" data-pin="' + g + '" value="' + esc(hostPins[g]) + '" aria-label="PIN for group ' + (g + 1) + '">' +
                        '<span class="mcount" data-mcount="' + g + '">' + list.length + '/' + CONFIG.maxMembersPerGroup + '</span></div>' +
                        (list.length ? '<div style="flex-basis:100%;font-size:13px;opacity:.9;padding-left:24px;display:flex;flex-wrap:wrap;gap:6px;align-items:center">Members: ' +
                            list.map(function (p) {
                                return '<span style="background:rgba(255,255,255,.12);padding:2px 8px;border-radius:99px">' + esc(p.name) +
                                    ' <button type="button" data-act="kick" data-pid="' + esc(p.id) + '" aria-label="Remove ' + esc(p.name) + '" style="background:none;border:0;cursor:pointer;font-weight:800;margin-left:4px;color:#ffb4b7">\u00d7</button></span>';
                            }).join('') + '</div>' : '') +
                        '</div>';
                }).join('') + '</div>' +
                '<div class="pin-actions" style="margin-top:16px">' +
                '<div style="display:flex;gap:10px;flex-wrap:wrap">' +
                '<button type="button" class="btn" data-act="toggle-pins">' + (showSetupPins ? 'Hide PINs' : 'Show PINs') + '</button>' +
                '<button type="button" class="btn" data-act="rand-pins">Randomize PINs</button>' +
                '<button type="button" class="btn" data-act="copy-pins">Copy PINs for leaders</button>' +
                '</div>' +
                '<button type="button" class="btn primary" data-act="to-rules">Go to Rules</button>' +
                '</div></section>';
        }
        var rules = '<div class="rules">' + RULES.map(function (r, i) {
            return '<div class="rule"><span class="rn">' + (i + 1) + '</span><div><h3>' + esc(r[0]) + '</h3><p>' + esc(r[1]) + '</p></div></div>';
        }).join('') + '</div>';
        var wait = role === 'player' ? '<p class="hint-line">You are ' + esc(myName) + ' (' + esc(nm(me)) + '). Waiting for the host to start the game.</p>' : '';
        return '<section class="hero wide"><h1>Five-Way Feud</h1>' +
            '<p class="lead">Five groups. One board. The fastest buzzer goes first.</p>' + rules + wait + '</section>';
    }

    function explainScene(p) {
        return '<section class="explain"><h2>' + esc(p.title) + (p.tag ? ': ' + esc(p.tag) : '') + '</h2><ul>' +
            p.explain.map(function (l) { return '<li>' + esc(l) + '</li>'; }).join('') + '</ul></section>';
    }

    function boardHtml(p) {
        var rows = Math.ceil(p.answers.length / 2);
        var tiles = p.answers.map(function (a, i) {
            var pts = a[1] * p.mult;
            if (state.revealed[i]) {
                var by = state.revealedBy[i];
                var cls = by >= 0 ? 'shown' : 'missed';
                return '<div class="tile ' + cls + (popSet[i] ? ' pop' : '') + '" style="--gc:' + (by >= 0 ? COLORS[by] : 'transparent') + '">' +
                    '<span class="txt">' + esc(a[0]) + '</span><span class="pts">' + pts + '</span></div>';
            }
            var clickable = role === 'host' && state.stage === 'answer';
            var key = role === 'host' && keyOn;
            return '<div class="tile hidden' + (clickable ? ' clickable' : '') + (key ? ' key' : '') + '"' +
                (clickable ? ' data-act="correct" data-i="' + i + '" role="button" tabindex="0" aria-label="Reveal answer ' + (i + 1) + '"' : '') + '>' +
                '<span class="num">' + (i + 1) + '</span>' +
                (key ? '<span class="hint">' + esc(a[0]) + ' (' + pts + ')</span>' : '') + '</div>';
        }).join('');
        return '<div class="board" style="--rows:' + rows + '">' + tiles + '</div>';
    }

    function statusBar() {
        var s = state, body = '', timer = false, gc = '';
        if (s.stage === 'question') {
            body = esc(role === 'host' ? 'Read the question aloud on Google Meet. Buzzers are locked until you open them.' : 'Listen to the question on Google Meet. Buzzers open soon.');
        } else if (s.stage === 'buzz') {
            body = 'Buzzers are open! The fastest member answers first.';
        } else if (s.stage === 'answer') {
            gc = COLORS[s.turn];
            var whoHtml = '<span class="who-badge" style="--gc:' + gc + '">' + esc(nm(s.turn)) + (s.turnPlayer ? ' \u2014 ' + esc(s.turnPlayer) : '') + '</span>';
            if (s.timerExpired) body = whoHtml + " \u2014 Time's up! Reveal answer or mark Wrong.";
            else if (s.timerPaused) body = whoHtml + ' \u2014 Timer stopped. Reveal answer or mark Wrong.';
            else body = whoHtml + (s.steal ? ' is stealing! Answer on Google Meet!' : ' is answering! Answer on Google Meet!');
            timer = true;
        } else if (s.stage === 'postWrong') {
            if (stealEligible().length > 0) {
                body = role === 'host' ? 'Wrong! Click "Open Steal" to activate steal buzzers.' : 'Wrong answer! Waiting for the host to open steal...';
            } else {
                body = role === 'host' ? 'Wrong! No groups left to steal.' : 'Wrong answer! Waiting for the host...';
            }
        } else if (s.stage === 'steal') {
            body = 'Steal! Groups that have not missed can buzz in.';
            timer = true;
        } else if (s.stage === 'roundEnd') {
            var max = Math.max.apply(null, s.roundPts);
            var txt = 'Round over.';
            if (max > 0) {
                txt += ' Best this round: ' + allGroups().filter(function (g) { return s.roundPts[g] === max; }).map(nm).join(' and ') + ' (+' + max + ').';
            }
            body = esc(txt);
        }
        return '<div class="status"' + (gc ? ' style="--gc:' + gc + '"' : '') + '>' + (gc ? '<i class="sw"></i>' : '') +
            '<span>' + body + '</span>' +
            (timer ? '<div class="timer" id="timer"><div class="fill" id="tfill"></div><span class="secs" id="tsecs"></span></div>' : '') + '</div>';
    }

    function roundScene(p) {
        return '<div class="question">' + esc(p.question) + '</div>' + boardHtml(p) + statusBar();
    }

    function finalScene() {
        var st = standings();
        var rows = st.map(function (r, k) {
            var shown = k >= N - state.finalShown;
            var first = shown && r.rank === 1 && state.finalShown === N;
            return '<div class="rank' + (shown ? '' : ' hid') + (first ? ' first' : '') + '" style="--gc:' + COLORS[r.g] + '">' +
                '<span class="pos">' + r.rank + '</span><span class="who">' + (shown ? esc(nm(r.g)) : '?') + '</span>' +
                '<span class="sc">' + (shown ? state.scores[r.g] : '') + '</span></div>';
        }).join('');
        var head = state.finalShown === N ? '<div class="winner">' + esc(winnerText()) + '</div>' : '<div class="sub">Highest score wins. Places are revealed from last to first.</div>';
        return head + '<div class="ranks">' + rows + '</div>';
    }

    function lanes() {
        var s = state;
        if (s.stage === 'lobby' || s.stage === 'final') return '';
        var inRound = ['question', 'buzz', 'answer', 'postWrong', 'steal', 'roundEnd'].indexOf(s.stage) >= 0;
        return '<section class="lanes">' + allGroups().map(function (g) {
            var cls = 'lane';
            var chip = '';
            if (inRound && !alive(g)) { cls += ' out'; chip = 'Out this round'; }
            if (s.stage === 'answer' && s.turn === g) {
                cls += ' live';
                chip = (s.steal ? 'Stealing' : 'Answering') + (s.turnPlayer ? ': ' + s.turnPlayer : '');
            }
            if (s.stage === 'buzz' && alive(g)) chip = 'Ready';
            if (s.stage === 'postWrong' && alive(g)) {
                chip = (g === s.failer || s.stealFailed.indexOf(g) >= 0) ? 'Missed' : 'Ready to steal';
            }
            if (s.stage === 'steal') {
                if (stealEligible().indexOf(g) >= 0) { cls += ' cansteal'; chip = 'Can steal'; }
                else if (alive(g)) chip = 'Missed';
            }
            if (role === 'player' && g === me) cls += ' mine';
            var xs = '';
            if (inRound) {
                for (var k = 0; k < CONFIG.maxStrikes; k++) xs += '<b class="x' + (k < s.strikes[g] ? ' on' : '') + '">\u2715</b>';
            }
            var gain = inRound && s.roundPts[g] > 0 ? '<span class="gain">+' + s.roundPts[g] + '</span>' : '';
            var cnt = role === 'host' ? (roster[g] ? roster[g].length : 0) : (s.counts ? (s.counts[g] || 0) : 0);
            return '<div class="' + cls + '" style="--gc:' + COLORS[g] + '"><div class="nm">' +
                (role === 'host' ? '<i class="dot' + (cnt ? ' on' : '') + '" data-dot="' + g + '"></i>' : '') +
                esc(nm(g)) +
                (role === 'host' ? '<span class="mcount">' + cnt + '/' + CONFIG.maxMembersPerGroup + '</span>' : '') +
                '</div>' +
                '<div class="score">' + s.scores[g] + gain + '</div>' +
                '<div class="chip">' + esc(chip) + '</div><div class="xs">' + xs + '</div></div>';
        }).join('') + '</section>';
    }

    function hostDock() {
        if (dockHidden) return '<button class="btn small ghost dockToggle" data-act="dock">Show controls (C)</button>';
        var s = state, h = '<section class="dock">';
        var pl = primaryLabel();
        if (pl && !(s.stage === 'lobby' && setupOpen)) h += '<button class="btn primary" data-act="primary">' + pl + '<kbd>Space</kbd></button>';
        if (s.stage === 'answer' || s.stage === 'steal') {
            h += '<button class="btn" data-act="toggletimer"' + (s.timerExpired ? ' disabled' : '') + '>' + (s.timerPaused ? 'Resume timer' : 'Stop timer') + '<kbd>T</kbd></button>';
        }
        if (s.stage === 'answer') h += '<button class="btn danger" data-act="wrong">Wrong<kbd>X</kbd></button>';
        if (s.stage === 'steal' || (s.stage === 'postWrong' && stealEligible().length > 0)) h += '<button class="btn" data-act="skipsteal">Skip steal</button>';
        if (['question', 'buzz', 'answer', 'postWrong', 'steal'].indexOf(s.stage) >= 0) h += '<button class="btn" data-act="endround">End round</button>';
        if (s.stage === 'lobby') h += '<button class="btn" data-act="setup">' + (setupOpen ? 'Back to rules' : 'Edit names &amp; PINs') + '<kbd>S</kbd></button>';
        if (!setupOpen) h += '<button class="btn" data-act="undo">Undo<kbd>Z</kbd></button>';
        h += '<span class="sep"></span>';
        if (s.stage === 'buzz' || s.stage === 'steal') {
            h += '<span class="lbl">Buzz for a group (keys 1 to 5):</span>';
            h += allGroups().map(function (g) {
                return '<button class="btn small bz" style="--gc:' + COLORS[g] + '" data-act="hostbuzz" data-g="' + g + '"' + (canBuzz(g) ? '' : ' disabled') + '>' + (g + 1) + '</button>';
            }).join('');
            h += '<span class="sep"></span>';
        }
        if (s.stage !== 'lobby') {
            h += '<span class="lbl">Adjust score:</span>' + allGroups().map(function (g) {
                return '<span class="adj" style="--gc:' + COLORS[g] + '"><b>' + (g + 1) + '</b>' +
                    '<button class="btn small ghost" data-act="adj" data-g="' + g + '" data-d="-5" aria-label="Minus 5 for group ' + (g + 1) + '">\u22125</button>' +
                    '<button class="btn small ghost" data-act="adj" data-g="' + g + '" data-d="5" aria-label="Plus 5 for group ' + (g + 1) + '">+5</button></span>';
            }).join('');
            h += '<span class="sep"></span>';
        }
        if (['question', 'buzz', 'answer', 'postWrong', 'steal', 'roundEnd'].indexOf(s.stage) >= 0) {
            h += '<span class="lbl">Violation / Strike (\u2715):</span>' + allGroups().map(function (g) {
                return '<span class="adj" style="--gc:' + COLORS[g] + '"><b>' + (g + 1) + '</b>' +
                    '<button class="btn small ghost" data-act="strike" data-g="' + g + '" data-d="-1" aria-label="Remove strike for group ' + (g + 1) + '"' + (s.strikes[g] <= 0 ? ' disabled' : '') + '>\u2212\u2715</button>' +
                    '<button class="btn small xbtn" data-act="strike" data-g="' + g + '" data-d="1" aria-label="Add violation strike for group ' + (g + 1) + '"' + (s.strikes[g] >= CONFIG.maxStrikes ? ' disabled' : '') + '>+\u2715</button></span>';
            }).join('');
            h += '<span class="sep"></span>';
        }
        h += '<button class="btn small ghost" data-act="key">' + (keyOn ? 'Hide answer key' : 'Show answer key') + ' (K)</button>';
        h += '<button class="btn small ghost" data-act="dock">Hide controls (C)</button>';
        h += '<button class="btn small ghost" data-act="newgame">New game</button>';
        return h + '</section>';
    }

    function buzzDock() {
        var s = state, can = canBuzz(me), label = 'Wait for the host', sub = '';
        if (s.stage === 'buzz') { label = 'BUZZ!'; sub = 'Tap, or press Space'; }
        else if (s.stage === 'steal') {
            if (can) { label = 'STEAL!'; sub = 'Tap, or press Space'; }
            else {
                label = 'Steal is open';
                sub = !alive(me) ? 'Your group is out this round.' : 'Your group already missed.';
            }
        } else if (s.stage === 'answer') {
            if (s.turn === me) {
                if (s.turnPlayer) {
                    label = (s.turnPlayer === myName ? 'Your turn! Answer on Google Meet' : s.turnPlayer + ' buzzed! Answer on Google Meet');
                } else {
                    label = s.steal ? 'Your steal! Answer on Google Meet' : 'Your group\'s turn! Answer on Google Meet';
                }
            } else {
                label = nm(s.turn) + (s.turnPlayer ? ' (' + s.turnPlayer + ')' : '') + ' is answering';
            }
        } else if (s.stage === 'postWrong') {
            label = 'Wrong answer!';
            sub = stealEligible().length > 0 ? 'Waiting for the host to open steal...' : 'Waiting for the host...';
        } else if (s.stage === 'question') { label = 'Buzzers locked'; sub = 'Wait for the host to open them.'; }
        else if (s.stage === 'roundEnd') { label = 'Round over'; }
        else if (s.stage === 'final') { label = 'Final tally'; }
        return '<section class="dock buzzdock"><button class="buzzer" data-act="buzz" style="--gc:' + COLORS[me] + '"' + (can ? '' : ' disabled') + '>' + esc(label) + '</button><small>' + esc(sub) + '</small></section>';
    }

    function render() {
        if (role === 'host' && !hostAuthed) {
            root.innerHTML = '<div class="app">' + topbar() + '<main>' + hostAuthScene() + '</main></div>';
            return;
        }
        if (role === 'player' && !joined) {
            root.innerHTML = '<div class="app">' + topbar() + '<main>' + playerJoinScene() + '</main></div>';
            return;
        }
        var s = state, p = part();
        popSet = {};
        if (p && p.kind === 'round' && prev.part === s.part) {
            s.revealed.forEach(function (r, i) { if (r && !prev.rev[i]) popSet[i] = true; });
        }
        var sceneHtml;
        if (role === 'host' && pendingResume) {
            root.innerHTML = '<div class="app">' + topbar() + '<main>' + resumeScene() + '</main></div>';
            prev = { part: s.part, rev: s.revealed.slice() };
            return;
        }
        if (s.stage === 'lobby') sceneHtml = lobbyScene();
        else if (s.stage === 'explain') sceneHtml = explainScene(p);
        else if (s.stage === 'final') sceneHtml = finalScene();
        else sceneHtml = roundScene(p);

        root.innerHTML = '<div class="app">' + topbar() + '<main>' + sceneHtml + '</main>' + lanes() +
            (role === 'host' ? hostDock() : buzzDock()) + '</div>';
        prev = { part: s.part, rev: s.revealed.slice() };
        updateTimerDom();
        updateConn();
    }

    function updateTimerDom() {
        var f = document.getElementById('tfill'), t = document.getElementById('tsecs'), box = document.getElementById('timer');
        if (!f || !t) return;
        var remain = 0;
        if (state.timerPaused) remain = Math.max(0, (state.timerRemain || 0) / 1000);
        else if (state.timerEnd) remain = Math.max(0, (state.timerEnd - Date.now()) / 1000);
        var pct = state.timerTotal ? remain / state.timerTotal : 0;
        f.style.width = (pct * 100) + '%';
        if (state.timerExpired) t.textContent = "Time's up!";
        else if (state.timerPaused) t.textContent = Math.ceil(remain) + ' (stopped)';
        else t.textContent = state.timerEnd ? Math.ceil(remain) : '';
        if (box) box.classList.toggle('low', state.timerExpired || (!state.timerPaused && remain <= 5 && state.timerEnd > 0));
    }

    function updateConn() {
        if (role !== 'host') return;
        for (var g = 0; g < N; g++) {
            var on = (roster[g] && roster[g].length > 0) || (Date.now() - Number(store.get('ff5.hb.' + g) || 0) < 5000);
            var nodes = document.querySelectorAll('[data-dot="' + g + '"]');
            for (var i = 0; i < nodes.length; i++) nodes[i].classList.toggle('on', on);
        }
    }

    /* ---------------- input ---------------- */
    function act(a, d) {
        if (a === 'mute') { muted = !muted; store.set(MUTE, muted ? '1' : '0'); render(); return; }
        if (a === 'back-picker') { location.hash = ''; return; }
        if (a === 'pick-g' && role === 'player' && !joined) {
            me = Number(d.g);
            joinErr = '';
            render();
            return;
        }
        if (a === 'leave' && role === 'player') {
            sendToHost({ t: 'leave', playerId: myPlayerId }, '');
            joined = false;
            sess.del('ff5.player');
            render();
            return;
        }
        if (a === 'buzz') { if (role === 'player' && joined && canBuzz(me)) sendBuzz(me); return; }
        if (role !== 'host' || !hostAuthed) return;
        if (a === 'resume') { pendingResume = false; broadcast(); render(); return; }
        if (a === 'fresh') {
            pendingResume = false; state = newState(state.names); hist.length = 0; setupOpen = true; commit(null); return;
        }
        if (a === 'dock') { dockHidden = !dockHidden; render(); }
        else if (a === 'setup' || a === 'to-rules') { setupOpen = (a === 'setup') ? !setupOpen : false; broadcast(); render(); }
        else if (a === 'toggle-pins') { showSetupPins = !showSetupPins; render(); }
        else if (a === 'rand-pins') randomizePins();
        else if (a === 'copy-pins') copyPins();
        else if (a === 'kick') kickMember(d.pid);
        else if (a === 'key') { keyOn = !keyOn; render(); }
        else if (a === 'primary') primary();
        else if (a === 'toggletimer') toggleTimer();
        else if (a === 'correct') markCorrect(Number(d.i));
        else if (a === 'wrong') markWrong();
        else if (a === 'skipsteal') skipSteal();
        else if (a === 'endround') endRoundNow();
        else if (a === 'undo') undo();
        else if (a === 'hostbuzz') handleBuzz(Number(d.g), '');
        else if (a === 'adj') adjust(Number(d.g), Number(d.d));
        else if (a === 'strike') adjustStrike(Number(d.g), Number(d.d));
        else if (a === 'newgame') newGame();
    }

    root.addEventListener('click', function (e) {
        var b = e.target.closest('[data-act]');
        if (!b || b.disabled) return;
        act(b.dataset.act, b.dataset);
    });

    root.addEventListener('submit', function (e) {
        if (e.target.id === 'hostAuthForm') {
            e.preventDefault();
            var inp = document.getElementById('hostPinIn');
            var val = inp ? inp.value.trim() : '';
            if (val === String(CONFIG.hostPin)) {
                hostAuthed = true;
                hostAuthErr = '';
                sess.set('ff5.hostAuth', '1');
                startApiSync();
                startMqtt();
                initHostPeer();
                broadcast();
                render();
            } else {
                hostAuthErr = 'Incorrect Host PIN.';
                render();
            }
        } else if (e.target.id === 'playerJoinForm') {
            e.preventDefault();
            var ni = document.getElementById('pNameIn');
            var pi = document.getElementById('pPinIn');
            if (ni) myName = ni.value;
            if (pi) myPin = pi.value;
            submitJoin();
        }
    });

    root.addEventListener('input', function (e) {
        var t = e.target;
        if (t.id === 'pNameIn') myName = t.value;
        else if (t.id === 'pPinIn') myPin = t.value;
        else if (role === 'host' && hostAuthed && t.matches && t.matches('input[data-pin]')) {
            var g = Number(t.dataset.pin);
            hostPins[g] = t.value.trim() || CONFIG.groupPins[g];
            savePins();
        }
    });

    root.addEventListener('change', function (e) {
        var inp = e.target;
        if (role !== 'host' || !hostAuthed || !inp.matches) return;
        if (inp.matches('input[data-name]')) {
            var g = Number(inp.dataset.name);
            snap();
            state.names[g] = inp.value.trim() || ('Group ' + (g + 1));
            commit(null);
            sendToAllPlayers({ t: 'hello', names: state.names, counts: memberCounts() });
            if (bc) bc.postMessage({ t: 'hello', names: state.names, counts: memberCounts() });
        } else if (inp.matches('input[data-pin]')) {
            var gp = Number(inp.dataset.pin);
            hostPins[gp] = inp.value.trim() || CONFIG.groupPins[gp];
            savePins();
        }
    });

    document.addEventListener('keydown', function (e) {
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (role === 'host' && (!hostAuthed || pendingResume)) return;
        if (role === 'player' && !joined) return;
        var tg = e.target;
        if (tg && tg.matches && tg.matches('input,textarea,select')) return;
        var k = e.key.toLowerCase();
        var el = tg && tg.closest ? tg.closest('[data-act]') : null;
        if (el && (k === 'enter' || k === ' ')) { e.preventDefault(); if (!e.repeat) el.click(); return; }
        if (role === 'player') {
            if ((k === ' ' || k === 'enter' || k === String(me + 1)) && canBuzz(me)) {
                e.preventDefault();
                if (!e.repeat) sendBuzz(me);
            }
            return;
        }
        if (setupOpen) return;
        if (k === ' ' || k === 'enter') { e.preventDefault(); if (!e.repeat) primary(); }
        else if (k >= '1' && k <= '5') handleBuzz(Number(k) - 1, '');
        else if (k === 't') toggleTimer();
        else if (k === 'x') markWrong();
        else if (k === 'z') undo();
        else if (k === 'k') act('key', {});
        else if (k === 'c') act('dock', {});
        else if (k === 's' && state.stage === 'lobby') act('setup', {});
    });

    /* ---------------- clock ---------------- */
    var tickCount = 0;
    setInterval(function () {
        tickCount++;
        if (role === 'host' && hostAuthed && !pendingResume && !state.timerPaused && state.timerEnd && Date.now() >= state.timerEnd) onTimerEnd();
        updateTimerDom();
        if (role === 'host' && hostAuthed && tickCount % 5 === 0) updateConn();
        if (role === 'host' && hostAuthed && tickCount % 25 === 0) pruneRoster();
        if (role === 'player' && joined && tickCount % 20 === 1) {
            sendToHost({ t: 'hb', g: me, playerId: myPlayerId }, '');
            store.set('ff5.hb.' + me, String(Date.now()));
        }
    }, 200);

    if (role === 'host' && hostAuthed) {
        startApiSync();
        startMqtt();
        initHostPeer();
        broadcast();
    } else if (role === 'player') {
        try {
            var cached = JSON.parse(store.get(KEY) || 'null');
            if (cached && Array.isArray(cached.names)) lobbyNames = cached.names;
            if (cached && Array.isArray(cached.counts)) lobbyCounts = cached.counts;
        } catch (e) { }
        if (bc) bc.postMessage({ t: 'ping_hello' });
        startApiSync();
        startMqtt();
        initPlayerPeer();
        if (savedPlayer && !joined && me >= 0 && myName && myPin && bc) {
            setTimeout(function () { if (!joined && !joinBusy) submitJoin(); }, 250);
        }
    }
    render();
})();
