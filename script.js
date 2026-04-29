/**
 * ENGINE CONFIGURATION & STATE
 */
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let width, height;

let audioCtx, masterGain, compressor, globalLPF, globalHPF, lfo, lfoGain, customWave;
let isPlaying = false;
let startTime = 0;
let nextNoteTimes =[];
let trackBeats =[]; // Dynamically calculated sequence algorithms

// Synth Parameters State
let params = {
    bpm: 60.00,
    algo: 'linear', tracks: 80, base: 1,
    wave: 'custom', mode: 'poly', vol: 0.6, tune: 0,
    a: 0.01, d: 0.2, s: 0.1, r: 1.0,
    lpf: 12000, hpf: 30, lfoRate: 0, mod: 0, envMod: 2000
};

let activeVoices = new Map(); // For tracking polyphony/mono stealing
let lastMonoVoice = null;
const BASE_FREQ = 44; 

// Keyboard mapping (QWERTY chromatic-ish layout to Tracks 0-25)
const keyMap = {
    'q':0, 'w':1, 'e':2, 'r':3, 't':4, 'y':5, 'u':6, 'i':7, 'o':8, 'p':9,
    'a':10,'s':11,'d':12,'f':13,'g':14,'h':15,'j':16,'k':17,'l':18,
    'z':19,'x':20,'c':21,'v':22,'b':23,'n':24,'m':25
};

// UI Elements
const ui = {
    btnPlay: document.getElementById('btn-play'),
    iconPlay: document.getElementById('icon-play'),
    iconStop: document.getElementById('icon-stop'),
    bpmDisplay: document.getElementById('bpm-display'),
    bpmUpF: document.getElementById('bpm-fine-up'), bpmUpC: document.getElementById('bpm-coarse-up'),
    bpmDnF: document.getElementById('bpm-fine-down'), bpmDnC: document.getElementById('bpm-coarse-down'),
    algo: document.getElementById('seq-algo'), tracks: document.getElementById('seq-tracks'), base: document.getElementById('seq-base'),
    valTracks: document.getElementById('val-tracks'), valBase: document.getElementById('val-base'),
    wave: document.getElementById('syn-wave'), mode: document.getElementById('syn-mode'),
    vol: document.getElementById('syn-vol'), tune: document.getElementById('syn-osc'),
    a: document.getElementById('syn-atk'), d: document.getElementById('syn-dec'),
    s: document.getElementById('syn-sus'), r: document.getElementById('syn-rel'),
    lpf: document.getElementById('syn-lpf'), hpf: document.getElementById('syn-hpf'),
    lfoRate: document.getElementById('syn-lfo-rate'), mod: document.getElementById('syn-mod'), env: document.getElementById('syn-env')
};

// Handle Resizing
function resize() {
    width = canvas.width = window.innerWidth;
    height = canvas.height = window.innerHeight;
}
window.addEventListener('resize', resize);
resize();

/**
 * MATH & ALGORITHMS
 */
function isPrime(num) {
    for(let i = 2, s = Math.sqrt(num); i <= s; i++) if(num % i === 0) return false;
    return num > 1;
}

function generateSequence() {
    trackBeats =[];
    let currentPrime = 2;
    for (let i = 0; i < params.tracks; i++) {
        let b = params.base;
        switch(params.algo) {
            case 'linear': trackBeats.push(b + i); break;
            case 'evens': trackBeats.push(b + (i * 2) + (b%2===0?0:1)); break;
            case 'odds': trackBeats.push(b + (i * 2) + (b%2!==0?0:1)); break;
            case 'primes':
                while(!isPrime(currentPrime)) currentPrime++;
                trackBeats.push(currentPrime);
                currentPrime++;
                break;
        }
    }
}

/**
 * AUDIO ENGINE
 */
function initAudio() {
    if(audioCtx) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContext();

    // Custom Wave
    const real = new Float32Array([0, 1, 0.6, 0.3, 0.1, 0.05]); 
    const imag = new Float32Array([0, 0, 0, 0, 0, 0]);
    customWave = audioCtx.createPeriodicWave(real, imag);

    // Global Routing
    masterGain = audioCtx.createGain();
    globalLPF = audioCtx.createBiquadFilter();
    globalHPF = audioCtx.createBiquadFilter();
    compressor = audioCtx.createDynamicsCompressor();

    globalLPF.type = 'lowpass';
    globalHPF.type = 'highpass';
    
    // Global LFO mapping to LPF
    lfo = audioCtx.createOscillator();
    lfoGain = audioCtx.createGain();
    lfo.connect(lfoGain);
    lfoGain.connect(globalLPF.detune);
    lfo.start();

    // Chains
    masterGain.connect(globalLPF);
    globalLPF.connect(globalHPF);
    globalHPF.connect(compressor);
    compressor.connect(audioCtx.destination);
    
    updateAudioParams();
}

function updateAudioParams() {
    if(!audioCtx) return;
    masterGain.gain.setTargetAtTime(params.vol, audioCtx.currentTime, 0.05);
    globalLPF.frequency.setTargetAtTime(params.lpf, audioCtx.currentTime, 0.05);
    globalHPF.frequency.setTargetAtTime(params.hpf, audioCtx.currentTime, 0.05);
    lfo.frequency.setTargetAtTime(params.lfoRate, audioCtx.currentTime, 0.05);
    lfoGain.gain.setTargetAtTime(params.mod, audioCtx.currentTime, 0.05);
}

// Voice architecture
function triggerVoice(time, trackIndex, isKeyboard = false) {
    if(!audioCtx) return;

    if(params.mode === 'mono' && lastMonoVoice) {
        // Voice Stealing
        lastMonoVoice.gain.gain.cancelScheduledValues(time);
        lastMonoVoice.gain.gain.setTargetAtTime(0, time, 0.01);
        lastMonoVoice.osc.stop(time + 0.1);
    }

    const osc = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    const filterEnv = audioCtx.createBiquadFilter();

    // Pitch Mapping (Harmonic series based on track index + tuning parameter)
    let freq = BASE_FREQ * (trackIndex + 1);
    freq = freq * Math.pow(2, params.tune / 12); // Apply OSC tuning (semitones)

    if (params.wave === 'custom') osc.setPeriodicWave(customWave);
    else osc.type = params.wave;
    osc.frequency.value = freq;

    // Filter Envelope Setup (Per Voice)
    filterEnv.type = 'lowpass';
    filterEnv.frequency.setValueAtTime(Math.max(100, params.lpf - params.envMod), time);
    filterEnv.frequency.linearRampToValueAtTime(Math.min(20000, params.lpf + params.envMod), time + params.a);
    filterEnv.frequency.exponentialRampToValueAtTime(params.lpf, time + params.a + params.d);

    // Amplitude ADSR Setup
    const trackGain = 0.15 / Math.sqrt(trackIndex + 1); // Velocity balancing
    gainNode.gain.setValueAtTime(0, time);
    gainNode.gain.linearRampToValueAtTime(trackGain, time + params.a); // Attack
    gainNode.gain.exponentialRampToValueAtTime(trackGain * params.s || 0.0001, time + params.a + params.d); // Decay to Sustain
    
    // Release (Auto-release for sequencer, manual for keyboard hold could be added later)
    let releaseTime = time + params.a + params.d + (isKeyboard ? 0.2 : 0.1); 
    gainNode.gain.setValueAtTime(trackGain * params.s || 0.0001, releaseTime);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, releaseTime + params.r);

    osc.connect(filterEnv);
    filterEnv.connect(gainNode);
    gainNode.connect(masterGain);

    osc.start(time);
    osc.stop(releaseTime + params.r + 0.1);

    if(params.mode === 'mono') {
        lastMonoVoice = { osc, gain: gainNode };
    }
}

/**
 * SEQUENCER & SCHEDULER
 */
function getCycleTime() {
    return 240 / params.bpm; // Assume 1 cycle = 4 beats (1 measure in 4/4)
}

function updateBPMFormat() {
    let parts = params.bpm.toFixed(2).split('.');
    ui.bpmDisplay.value = parts[0].padStart(3, '0') + '.' + parts[1];
}

function changeBPM(delta) {
    if (!isPlaying) {
        params.bpm = Math.max(10, Math.min(999, params.bpm + delta));
        updateBPMFormat();
        return;
    }

    // Seamless BPM changing (maintain playhead phase)
    let oldCycle = getCycleTime();
    let phase = (audioCtx.currentTime - startTime) / oldCycle;
    
    params.bpm = Math.max(10, Math.min(999, params.bpm + delta));
    updateBPMFormat();
    
    let newCycle = getCycleTime();
    startTime = audioCtx.currentTime - (phase * newCycle); // Re-anchor start time

    // Re-calculate next note times based on new cycle and current phase
    for (let i = 0; i < params.tracks; i++) {
        let beats = trackBeats[i];
        let interval = newCycle / beats;
        let currentBeat = Math.ceil((audioCtx.currentTime - startTime) / interval);
        nextNoteTimes[i] = startTime + (currentBeat * interval);
    }
}

function schedule() {
    if (!isPlaying) return;
    let currentTime = audioCtx.currentTime;
    let lookahead = 0.1; // 100ms scheduler window
    let cycleTime = getCycleTime();

    for (let i = 0; i < params.tracks; i++) {
        let beats = trackBeats[i];
        let interval = cycleTime / beats;

        while (nextNoteTimes[i] < currentTime + lookahead) {
            triggerVoice(nextNoteTimes[i], i, false);
            nextNoteTimes[i] += interval;
        }
    }
    setTimeout(schedule, 25);
}

function togglePlay() {
    initAudio();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    isPlaying = !isPlaying;
    ui.iconPlay.style.display = isPlaying ? 'none' : 'block';
    ui.iconStop.style.display = isPlaying ? 'block' : 'none';

    if (isPlaying) {
        startTime = audioCtx.currentTime + 0.05;
        generateSequence(); // Ensure sequence is mapped
        let cycleTime = getCycleTime();
        for (let i = 0; i < params.tracks; i++) {
            nextNoteTimes[i] = startTime;
        }
        schedule();
    }
}

/**
 * VISUAL RENDERER
 */
function draw() {
    requestAnimationFrame(draw);
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, width, height);

    if (!isPlaying || !audioCtx) return;

    const elapsedTime = audioCtx.currentTime - startTime;
    const cycleTime = getCycleTime();
    const cycleProgress = (elapsedTime % cycleTime) / cycleTime;
    const lineX = cycleProgress * width;
    const trackHeight = height / params.tracks;
    const PI2 = Math.PI * 2;
    const defaultRadius = Math.max(1, trackHeight * 0.25);

    // Track Guidelines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.02)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < params.tracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Render Dots Efficiently
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.beginPath();
    let activeDots =[];

    for (let i = 0; i < params.tracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        const beats = trackBeats[i];

        for (let k = 0; k < beats; k++) {
            const dotX = (k / beats) * width;
            let dist = lineX - dotX;
            
            if (dist < -width / 2) dist += width;
            if (dist > width / 2) dist -= width;

            if (dist >= -width * 0.005 && dist < width * 0.04) {
                activeDots.push({x: dotX, y: y, dist: dist});
            } else {
                ctx.moveTo(dotX + defaultRadius, y);
                ctx.arc(dotX, y, defaultRadius, 0, PI2);
            }
        }
    }
    ctx.fill(); 

    // Active Glowing Dots
    for (let i = 0; i < activeDots.length; i++) {
        let dot = activeDots[i];
        let brightness, radius;

        if (dot.dist >= 0) {
            const intensity = 1 - (dot.dist / (width * 0.04));
            brightness = 0.15 + 0.85 * Math.pow(intensity, 2);
            radius = trackHeight * (0.25 + 0.3 * intensity);
        } else {
            brightness = 1;
            radius = trackHeight * 0.5;
        }

        ctx.fillStyle = `rgba(255, 255, 255, ${brightness})`;
        ctx.beginPath();
        ctx.arc(dot.x, dot.y, Math.max(1, radius), 0, PI2);
        ctx.fill();
    }

    // Playhead line
    ctx.shadowColor = '#ff0044';
    ctx.shadowBlur = 10;
    ctx.strokeStyle = '#ff0044';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(lineX, 0);
    ctx.lineTo(lineX, height);
    ctx.stroke();
    ctx.shadowBlur = 0;
}

/**
 * EVENTS & BINDINGS
 */
// Transport
ui.btnPlay.addEventListener('click', togglePlay);
ui.bpmUpF.addEventListener('click', () => changeBPM(0.01));
ui.bpmDnF.addEventListener('click', () => changeBPM(-0.01));
ui.bpmUpC.addEventListener('click', () => changeBPM(1.00));
ui.bpmDnC.addEventListener('click', () => changeBPM(-1.00));

// Sequence
function updateSeq() {
    params.algo = ui.algo.value;
    params.tracks = parseInt(ui.tracks.value);
    params.base = parseInt(ui.base.value);
    ui.valTracks.innerText = params.tracks;
    ui.valBase.innerText = params.base;
    generateSequence();
}
ui.algo.addEventListener('change', updateSeq);
ui.tracks.addEventListener('input', updateSeq);
ui.base.addEventListener('input', updateSeq);

// Synth Settings
function bindParam(element, key, isFloat=true) {
    element.addEventListener('input', (e) => {
        params[key] = isFloat ? parseFloat(e.target.value) : e.target.value;
        updateAudioParams();
    });
}
bindParam(ui.wave, 'wave', false); bindParam(ui.mode, 'mode', false);
bindParam(ui.vol, 'vol'); bindParam(ui.tune, 'tune');
bindParam(ui.a, 'a'); bindParam(ui.d, 'd'); bindParam(ui.s, 's'); bindParam(ui.r, 'r');
bindParam(ui.lpf, 'lpf'); bindParam(ui.hpf, 'hpf');
bindParam(ui.lfoRate, 'lfoRate'); bindParam(ui.mod, 'mod'); bindParam(ui.env, 'envMod');

// Keyboard Triggers
document.addEventListener('keydown', (e) => {
    // Prevent spacebar from pressing focused buttons double
    if (e.code === 'Space') {
        if(e.target.tagName !== 'INPUT') {
            e.preventDefault(); 
            togglePlay();
        }
        return;
    }
    
    // Ignore if typing in text fields (though we don't have text inputs right now, good practice)
    if (e.target.tagName === 'INPUT' && e.target.type === 'text') return;

    if (!e.repeat && keyMap[e.key] !== undefined) {
        initAudio();
        if (audioCtx.state === 'suspended') audioCtx.resume();
        triggerVoice(audioCtx.currentTime, keyMap[e.key], true);
    }
});

// Initialization calls
generateSequence();
updateBPMFormat();
requestAnimationFrame(draw);