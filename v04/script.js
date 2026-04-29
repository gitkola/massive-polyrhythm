/**
 * MASSIVE POLYRHYTHM SEQUENCER & SYNTHESIZER
 * Native Mobile fixes, Guaranteed Audio Context, +/- Value stepping
 */

const Primes =[2,3,5,7,11,13,17,19,23,29,31,37,41,43,47,53,59,61,67,71,73,79,83,89,97,101,103,107,109,113,127,131,137,139,149,151,157,163,167,173,179,181,191,193,197,199,211,223,227,229,233,239,241,251,257,263,269,271,277,281,283,293,307,311,313,317,331,337,347,349,353,359,367,373,379,383,389,397,401,409,419,421,431,433,439,443,449,457,461,463,467,479,487,491,499,503,509,521,523,541];

const DEFAULT_STATE = {
    bpm: 60.00, algo: 'linear', tracksCount: 80, offset: 0,
    wave: 'custom', poly: 'poly', baseFreq: 44, modDetune: 10,
    atk: 5, dec: 30, sus: 10, rel: 40,
    fAtk: 5, fDec: 30, fSus: 10, fRel: 40,
    lpf: 8000, hpf: 20, envAmt: 50, lfoRate: 5, lfoDepth: 0, vol: 60,
    waveDuration: 2.0 
};

let State = { ...DEFAULT_STATE };
let isPlaying = false;
let startTime = 0;
let nextNoteTimes = [];
let cycleDuration = 0;
let beatsArray =[];

const mainCanvas = document.getElementById('canvas');
const mainCtx = mainCanvas.getContext('2d');
const wfCanvas = document.getElementById('waveform-canvas');
const wfCtx = wfCanvas.getContext('2d');

let audioCtx, masterGain, compressor, analyser, lfo, lfoGain, customWave, activeVoices = [];
let analyserArray;
let audioLevelHistory =[];
let audioUnlocked = false;

// ==========================================
// PRESET MANAGEMENT & LOCAL STORAGE
// ==========================================
function loadSavedPresets() {
    try {
        const stored = localStorage.getItem('polyrhythm_presets');
        return stored ? JSON.parse(stored) : { 'Default': DEFAULT_STATE };
    } catch(e) { return { 'Default': DEFAULT_STATE }; }
}

function savePresetsData(presets) {
    localStorage.setItem('polyrhythm_presets', JSON.stringify(presets));
}

function populatePresetSelect(activeName = 'Default') {
    const select = document.getElementById('preset-select');
    select.innerHTML = '';
    const presets = loadSavedPresets();
    for (const name in presets) {
        const opt = document.createElement('option');
        opt.value = opt.textContent = name;
        select.appendChild(opt);
    }
    // Verify activeName exists, fallback to Default
    if(!presets[activeName]) activeName = 'Default';
    select.value = activeName;
}

function applyPreset(name) {
    const presets = loadSavedPresets();
    if (presets[name]) {
        State = { ...DEFAULT_STATE, ...presets[name] }; // Merge to ensure no missing keys
        localStorage.setItem('polyrhythm_last_preset', name);
        syncUI();
        updateSequenceData();
        updateAudioParams();
    }
}

document.getElementById('btn-save-preset').addEventListener('click', () => {
    const name = document.getElementById('preset-name').value.trim() || 'My Preset';
    const presets = loadSavedPresets();
    presets[name] = { ...State };
    savePresetsData(presets);
    populatePresetSelect(name);
    localStorage.setItem('polyrhythm_last_preset', name);
});

document.getElementById('btn-delete-preset').addEventListener('click', () => {
    const name = document.getElementById('preset-select').value;
    if (name === 'Default') return; 
    const presets = loadSavedPresets();
    delete presets[name];
    savePresetsData(presets);
    populatePresetSelect('Default');
    applyPreset('Default');
});

document.getElementById('preset-select').addEventListener('change', e => applyPreset(e.target.value));


// ==========================================
// DATA BINDING & UI CONTROLS ENGINE
// ==========================================
function syncUI() {
    document.querySelectorAll('[data-bind]').forEach(el => {
        const key = el.getAttribute('data-bind');
        if (State[key] !== undefined) el.value = State[key];
    });
    let str = parseFloat(State.bpm).toFixed(2);
    if (State.bpm < 10) str = "00" + str;
    else if (State.bpm < 100) str = "0" + str;
    document.getElementById('bpm-input').value = str;
}

// Data-bind Event Listener
document.addEventListener('input', (e) => {
    if(!e.target.hasAttribute('data-bind')) return;
    const key = e.target.getAttribute('data-bind');
    let val = (e.target.type === 'number' || e.target.type === 'range') ? parseFloat(e.target.value) : e.target.value;
    
    // Prevent NaN
    if(typeof val === 'number' && isNaN(val)) return;
    State[key] = val;
    
    // Sync sibling inputs (Range <-> Number)
    document.querySelectorAll(`[data-bind="${key}"]`).forEach(sibling => {
        if (sibling !== e.target) sibling.value = val;
    });['tracksCount', 'offset', 'algo'].includes(key) ? updateSequenceData() : updateAudioParams();
});

// +/- Fine Tune Buttons Logic
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.val-btn');
    if (!btn) return;
    
    const targetKey = btn.getAttribute('data-target');
    const step = parseFloat(btn.getAttribute('data-step'));
    const rangeInput = document.querySelector(`input[type="range"][data-bind="${targetKey}"]`);
    
    if (rangeInput) {
        let newVal = parseFloat(rangeInput.value) + step;
        const min = parseFloat(rangeInput.min);
        const max = parseFloat(rangeInput.max);
        
        // Handle JS float math inaccuracies
        newVal = Math.round(newVal * 1000) / 1000;
        newVal = Math.max(min, Math.min(max, newVal));
        
        rangeInput.value = newVal;
        rangeInput.dispatchEvent(new Event('input', { bubbles: true }));
    }
});


// ==========================================
// INITIALIZATION & RESIZING
// ==========================================
function resizeCanvases() {
    mainCanvas.width = document.getElementById('main-canvas-container').clientWidth;
    mainCanvas.height = document.getElementById('main-canvas-container').clientHeight;
    wfCanvas.width = document.getElementById('waveform-wrapper').clientWidth;
    wfCanvas.height = document.getElementById('waveform-wrapper').clientHeight;
}
new ResizeObserver(() => requestAnimationFrame(resizeCanvases)).observe(document.body);

// Apple Safari / Mobile Audio Unlocker Routine
function unlockAudio() {
    if (audioUnlocked) return;
    initAudio();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    
    // Play a silent buffer to securely unlock context on iOS
    const buffer = audioCtx.createBuffer(1, 1, 22050);
    const source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(audioCtx.destination);
    source.start(0);
    
    audioUnlocked = true;
    document.removeEventListener('touchstart', unlockAudio, true);
    document.removeEventListener('click', unlockAudio, true);
}
document.addEventListener('touchstart', unlockAudio, { once: true, capture: true });
document.addEventListener('click', unlockAudio, { once: true, capture: true });

function initAudio() {
    if (audioCtx) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContext();

    masterGain = audioCtx.createGain();
    
    compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 10;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    analyser = audioCtx.createAnalyser();
    analyser.fftSize = 2048;
    analyserArray = new Float32Array(analyser.fftSize);

    masterGain.connect(compressor);
    compressor.connect(analyser);
    analyser.connect(audioCtx.destination);

    const real = new Float32Array([0, 1, 0.6, 0.3, 0.1, 0.05]); 
    const imag = new Float32Array([0, 0, 0, 0, 0, 0]);
    customWave = audioCtx.createPeriodicWave(real, imag);

    lfo = audioCtx.createOscillator();
    lfoGain = audioCtx.createGain();
    lfo.type = 'sine';
    lfo.connect(lfoGain);
    lfo.start();
    
    updateAudioParams();
}


// ==========================================
// AUDIO SYNTHESIS ENGINE
// ==========================================
function playSynthNote(freq, time, panX = 0, isSequencer = false) {
    if (!audioCtx || isNaN(freq)) return;

    if (State.poly === 'mono') {
        activeVoices.forEach(v => {
            try { v.gain.gain.cancelScheduledValues(time); v.gain.gain.setValueAtTime(0, time); } catch(e){}
        });
        activeVoices =[];
    }

    const osc = audioCtx.createOscillator();
    const oscDetune = audioCtx.createOscillator();
    const vca = audioCtx.createGain();
    const lpf = audioCtx.createBiquadFilter();
    const hpf = audioCtx.createBiquadFilter();
    const panner = audioCtx.createStereoPanner();

    if (State.wave === 'custom') {
        osc.setPeriodicWave(customWave); oscDetune.setPeriodicWave(customWave);
    } else {
        osc.type = oscDetune.type = State.wave;
    }

    osc.frequency.value = oscDetune.frequency.value = freq;
    oscDetune.detune.value = State.modDetune; 

    lpf.type = 'lowpass';
    hpf.type = 'highpass';
    hpf.frequency.value = Math.max(10, State.hpf);

    const atk = State.atk / 100 * 2;
    const dec = State.dec / 100 * 2;
    const sus = State.sus / 100;
    const rel = State.rel / 100 * 5;
    const fAtk = State.fAtk / 100 * 2;
    const fDec = State.fDec / 100 * 2;
    const fSus = State.fSus / 100;
    const fRel = State.fRel / 100 * 5;

    const baseCutoff = Math.max(10, State.lpf);
    const peakCutoff = Math.min(20000, baseCutoff + (State.envAmt / 100 * 10000));
    const susCutoff = baseCutoff + ((peakCutoff - baseCutoff) * fSus);

    lpf.frequency.setValueAtTime(baseCutoff, time);
    lpf.frequency.linearRampToValueAtTime(peakCutoff, time + fAtk);
    lpf.frequency.exponentialRampToValueAtTime(Math.max(10, susCutoff), time + fAtk + fDec);
    lfoGain.connect(lpf.detune);

    const velocity = isSequencer ? (0.12 / Math.sqrt((freq/Math.max(1, State.baseFreq)) + 1)) : 0.3; 
    vca.gain.setValueAtTime(0, time);
    vca.gain.linearRampToValueAtTime(velocity, time + atk);
    vca.gain.exponentialRampToValueAtTime(Math.max(0.0001, velocity * sus), time + atk + dec);
    
    if (isSequencer) {
        vca.gain.setValueAtTime(Math.max(0.0001, velocity * sus), time + atk + dec);
        vca.gain.exponentialRampToValueAtTime(0.0001, time + atk + dec + rel);
        lpf.frequency.setValueAtTime(Math.max(10, susCutoff), time + fAtk + fDec);
        lpf.frequency.exponentialRampToValueAtTime(baseCutoff, time + atk + dec + fRel);
    }

    panner.pan.value = panX;
    osc.connect(lpf); oscDetune.connect(lpf);
    lpf.connect(hpf); hpf.connect(vca);
    vca.connect(panner); panner.connect(masterGain);

    osc.start(time); oscDetune.start(time);

    if (isSequencer) {
        const stopTime = time + Math.max(atk + dec + rel, fAtk + fDec + fRel) + 0.1;
        osc.stop(stopTime); oscDetune.stop(stopTime);
    }

    const voice = { osc, oscDetune, gain: vca, lpf: lpf, isSequencer };
    activeVoices.push(voice);
    setTimeout(() => { activeVoices = activeVoices.filter(v => v !== voice); }, 8000);
    return voice;
}


// ==========================================
// SEQUENCER SCHEDULING & LOGIC
// ==========================================
function updateSequenceData() {
    beatsArray =[];
    for (let i = 0; i < State.tracksCount; i++) {
        let n = i + State.offset;
        let beats = 1;
        switch(State.algo) {
            case 'linear': beats = n + 1; break;
            case 'evens': beats = (n + 1) * 2; break;
            case 'odds': beats = (n * 2) + 1; break;
            case 'primes': beats = Primes[n % Primes.length] || (n*2); break;
        }
        beatsArray.push(beats);
    }
    cycleDuration = (60 / Math.max(1, State.bpm)) * 4; 
    
    const newTimes =[];
    let ct = audioCtx ? audioCtx.currentTime : 0;
    for(let i=0; i<State.tracksCount; i++) newTimes[i] = nextNoteTimes[i] || ct;
    nextNoteTimes = newTimes;
}

function schedule() {
    if (!isPlaying) return;
    let currentTime = audioCtx.currentTime;
    let lookahead = 0.1; 

    for (let i = 0; i < State.tracksCount; i++) {
        let beats = beatsArray[i];
        let interval = cycleDuration / beats;

        while (nextNoteTimes[i] < currentTime + lookahead) {
            const freq = State.baseFreq * (i + 1);
            const panX = (i / Math.max(1, State.tracksCount - 1)) * 1.6 - 0.8;
            playSynthNote(freq, nextNoteTimes[i], panX, true);
            nextNoteTimes[i] += interval;
        }
    }
    setTimeout(schedule, 25);
}

function updateAudioParams() {
    if (!audioCtx) return;
    if (lfo && lfoGain) {
        lfo.frequency.value = State.lfoRate;
        lfoGain.gain.value = State.lfoDepth * 100; 
    }
    // Protect against weird saved volume values
    if (masterGain) masterGain.gain.value = Math.max(0, Math.min(1, State.vol / 100));
}


// ==========================================
// RENDERERS (Main Engine & Waveform View)
// ==========================================
function draw() {
    requestAnimationFrame(draw);
    
    // 1. Top Waveform Amplitude Visualizer
    if (analyser && wfCtx) {
        analyser.getFloatTimeDomainData(analyserArray);
        let sumSquare = 0;
        for (let i = 0; i < analyserArray.length; i++) sumSquare += analyserArray[i] * analyserArray[i];
        let rms = Math.sqrt(sumSquare / analyserArray.length);
        
        const now = performance.now();
        audioLevelHistory.push({ t: now, val: rms });
        
        const maxDurMs = State.waveDuration * 1000;
        audioLevelHistory = audioLevelHistory.filter(h => now - h.t <= maxDurMs);

        wfCtx.clearRect(0, 0, wfCanvas.width, wfCanvas.height);
        
        if (audioLevelHistory.length > 1) {
            wfCtx.fillStyle = 'rgba(255,0,68,0.1)';
            wfCtx.strokeStyle = '#ff0044';
            wfCtx.lineWidth = 2;
            
            wfCtx.beginPath();
            wfCtx.moveTo(0, wfCanvas.height);
            
            for (let i = 0; i < audioLevelHistory.length; i++) {
                const pt = audioLevelHistory[i];
                let age = now - pt.t;
                let x = wfCanvas.width * (1 - age / maxDurMs);
                let y = wfCanvas.height - (pt.val * wfCanvas.height * 2.5);
                y = Math.max(2, y); 
                wfCtx.lineTo(x, y);
            }
            wfCtx.lineTo(wfCanvas.width, wfCanvas.height);
            wfCtx.fill(); wfCtx.stroke();
        }
    }

    // 2. Main Polyrhythm Visualizer
    mainCtx.fillStyle = '#141414';
    mainCtx.fillRect(0, 0, mainCanvas.width, mainCanvas.height);

    if (!isPlaying || !audioCtx) return;

    const elapsedTime = audioCtx.currentTime - startTime;
    const cycleProgress = (elapsedTime % cycleDuration) / cycleDuration;
    const lineX = cycleProgress * mainCanvas.width;
    
    const numTracks = State.tracksCount;
    const trackHeight = mainCanvas.height / numTracks;
    const PI2 = Math.PI * 2;
    const defaultRadius = Math.max(1, trackHeight * 0.2);

    mainCtx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    mainCtx.lineWidth = 1;
    mainCtx.beginPath();
    for (let i = 0; i < numTracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        mainCtx.moveTo(0, y); mainCtx.lineTo(mainCanvas.width, y);
    }
    mainCtx.stroke();

    mainCtx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    mainCtx.beginPath();
    
    let activeDots =[]; 
    for (let i = 0; i < numTracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        const beats = beatsArray[i];

        for (let k = 0; k < beats; k++) {
            const dotX = (k / beats) * mainCanvas.width;
            let dist = lineX - dotX;
            if (dist < -mainCanvas.width / 2) dist += mainCanvas.width;
            if (dist > mainCanvas.width / 2) dist -= mainCanvas.width;

            if (dist >= -mainCanvas.width * 0.005 && dist < mainCanvas.width * 0.04) {
                activeDots.push({x: dotX, y: y, dist: dist});
            } else {
                mainCtx.moveTo(dotX + defaultRadius, y);
                mainCtx.arc(dotX, y, defaultRadius, 0, PI2);
            }
        }
    }
    mainCtx.fill(); 

    // Render Glowing Particles
    for (let i=0; i < activeDots.length; i++) {
        let dot = activeDots[i];
        let brightness, radius;
        if (dot.dist >= 0) {
            const intensity = 1 - (dot.dist / (mainCanvas.width * 0.04));
            brightness = 0.15 + 0.85 * Math.pow(intensity, 2);
            radius = trackHeight * (0.2 + 0.4 * intensity);
        } else {
            brightness = 1; radius = trackHeight * 0.5;
        }
        mainCtx.fillStyle = `rgba(255, 255, 255, ${brightness})`;
        mainCtx.beginPath();
        mainCtx.arc(dot.x, dot.y, Math.max(1, radius), 0, PI2);
        mainCtx.fill();
    }

    mainCtx.shadowColor = '#ff0044';
    mainCtx.shadowBlur = 10;
    mainCtx.strokeStyle = '#ff0044';
    mainCtx.lineWidth = 2;
    mainCtx.beginPath();
    mainCtx.moveTo(lineX, 0); mainCtx.lineTo(lineX, mainCanvas.height);
    mainCtx.stroke();
    mainCtx.shadowBlur = 0; 
}


// ==========================================
// TRANSPORT & KEYBOARD CONTROLS
// ==========================================
function togglePlay() {
    unlockAudio();
    
    isPlaying = !isPlaying;
    document.getElementById('icon-play').style.display = isPlaying ? 'none' : 'block';
    document.getElementById('icon-stop').style.display = isPlaying ? 'block' : 'none';

    if (isPlaying) {
        startTime = audioCtx.currentTime + 0.05;
        for (let i = 0; i < State.tracksCount; i++) nextNoteTimes[i] = startTime;
        schedule();
    } else {
        activeVoices.filter(v => v.isSequencer).forEach(v => {
            try { v.gain.gain.cancelScheduledValues(audioCtx.currentTime); v.gain.gain.setValueAtTime(0, audioCtx.currentTime); } catch(e){}
        });
    }
}
document.getElementById('btn-play-stop').addEventListener('click', togglePlay);

function adjustBpm(amount) {
    State.bpm = Math.max(1, Math.min(999, State.bpm + amount));
    syncUI(); updateSequenceData();
}
document.getElementById('bpm-coarse-down').addEventListener('click', () => adjustBpm(-10));
document.getElementById('bpm-fine-down').addEventListener('click', () => adjustBpm(-1));
document.getElementById('bpm-fine-up').addEventListener('click', () => adjustBpm(1));
document.getElementById('bpm-coarse-up').addEventListener('click', () => adjustBpm(10));
document.getElementById('bpm-input').addEventListener('change', (e) => {
    let val = parseFloat(e.target.value);
    if (!isNaN(val)) { State.bpm = val; syncUI(); updateSequenceData(); }
});

// Synth Keyboard mapping
const keyMap = { 'KeyA':0, 'KeyW':1, 'KeyS':2, 'KeyE':3, 'KeyD':4, 'KeyF':5, 'KeyT':6, 'KeyG':7, 'KeyY':8, 'KeyH':9, 'KeyU':10, 'KeyJ':11 };
const activeKeys = {};

window.addEventListener('keydown', e => {
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); return; }
    
    if (keyMap[e.code] !== undefined && !activeKeys[e.code]) {
        unlockAudio();
        const freq = 130.81 * Math.pow(2, keyMap[e.code] / 12); 
        activeKeys[e.code] = playSynthNote(freq, audioCtx.currentTime, 0, false);
    }
});

window.addEventListener('keyup', e => {
    if (activeKeys[e.code]) {
        const voice = activeKeys[e.code];
        const time = audioCtx.currentTime;
        try {
            voice.gain.gain.cancelScheduledValues(time);
            voice.gain.gain.setValueAtTime(voice.gain.gain.value, time);
            voice.gain.gain.exponentialRampToValueAtTime(0.0001, time + (State.rel / 100 * 5));
            voice.lpf.frequency.cancelScheduledValues(time);
            voice.lpf.frequency.setValueAtTime(voice.lpf.frequency.value, time);
            voice.lpf.frequency.exponentialRampToValueAtTime(Math.max(10, State.lpf), time + (State.fRel / 100 * 5));
        } catch(err) {}
        delete activeKeys[e.code];
    }
});

// Boot Setup
const lastPreset = localStorage.getItem('polyrhythm_last_preset') || 'Default';
populatePresetSelect(lastPreset);
applyPreset(lastPreset);
draw();