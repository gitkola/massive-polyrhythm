/**
 * MASSIVE POLYRHYTHM SEQUENCER & SYNTHESIZER
 */

// State and Configuration
const State = {
    isPlaying: false,
    bpm: 60.00,
    startTime: 0,
    nextNoteTimes:[],
    cycleDuration: 0, 
    tracksCount: 80,
    algo: 'linear',
    offset: 0,
    beatsArray:[],
    
    // Synth Params
    synth: {
        wave: 'custom', poly: 'poly',
        baseFreq: 44, modDetune: 10,
        atk: 0.05, dec: 0.3, sus: 0.1, rel: 0.4,
        lpf: 8000, hpf: 20, envAmt: 0.5,
        lfoRate: 5, lfoDepth: 0, vol: 0.6
    }
};

// Math generation for algorithms
const Primes =[2,3,5,7,11,13,17,19,23,29,31,37,41,43,47,53,59,61,67,71,73,79,83,89,97,101,103,107,109,113,127,131,137,139,149,151,157,163,167,173,179,181,191,193,197,199,211,223,227,229,233,239,241,251,257,263,269,271,277,281,283,293,307,311,313,317,331,337,347,349,353,359,367,373,379,383,389,397,401,409,419,421,431,433,439,443,449,457,461,463,467,479,487,491,499,503,509,521,523,541];

// DOM Elements
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
let width, height;

// Audio Context & Global Nodes
let audioCtx, masterGain, lfo, lfoGain, customWave, activeVoices =[];

// UI Elements
const btnPlayStop = document.getElementById('btn-play-stop');
const iconPlay = document.getElementById('icon-play');
const iconStop = document.getElementById('icon-stop');
const bpmInput = document.getElementById('bpm-input');
const valTracks = document.getElementById('val-tracks');
const valOffset = document.getElementById('val-offset');

// ==========================================
// INITIALIZATION & RESIZING
// ==========================================
function resize() {
    width = canvas.width = canvas.parentElement.clientWidth;
    height = canvas.height = canvas.parentElement.clientHeight;
}
window.addEventListener('resize', resize);
resize();

function initAudio() {
    if (audioCtx) return;
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    audioCtx = new AudioContext();

    masterGain = audioCtx.createGain();
    
    // Master Compressor to prevent blowing out speakers
    const compressor = audioCtx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 10;
    compressor.ratio.value = 12;
    compressor.attack.value = 0.003;
    compressor.release.value = 0.25;

    // Custom Pluck Wave
    const real = new Float32Array([0, 1, 0.6, 0.3, 0.1, 0.05]); 
    const imag = new Float32Array([0, 0, 0, 0, 0, 0]);
    customWave = audioCtx.createPeriodicWave(real, imag);

    // Global LFO setup (modulates filter cutoff globally)
    lfo = audioCtx.createOscillator();
    lfoGain = audioCtx.createGain();
    lfo.type = 'sine';
    lfo.connect(lfoGain);
    lfo.start();

    masterGain.connect(compressor);
    compressor.connect(audioCtx.destination);
    
    updateAudioParams();
}

// ==========================================
// AUDIO SYNTHESIS ENGINE
// ==========================================
function playSynthNote(freq, time, panX = 0, isSequencer = false) {
    if (!audioCtx) return;

    // Handle Monophonic mode
    if (State.synth.poly === 'mono') {
        activeVoices.forEach(v => {
            try { v.gain.gain.cancelScheduledValues(time); v.gain.gain.setValueAtTime(0, time); } catch(e){}
        });
        activeVoices =[];
    }

    const osc = audioCtx.createOscillator();
    const oscDetune = audioCtx.createOscillator(); // 2nd osc for thickness
    const vca = audioCtx.createGain();
    const lpf = audioCtx.createBiquadFilter();
    const hpf = audioCtx.createBiquadFilter();
    const panner = audioCtx.createStereoPanner();

    // Waveform
    if (State.synth.wave === 'custom') {
        osc.setPeriodicWave(customWave);
        oscDetune.setPeriodicWave(customWave);
    } else {
        osc.type = State.synth.wave;
        oscDetune.type = State.synth.wave;
    }

    // Frequencies & Detune
    osc.frequency.value = freq;
    oscDetune.frequency.value = freq;
    oscDetune.detune.value = State.synth.modDetune; // Mod param used as detune

    // Filters
    lpf.type = 'lowpass';
    hpf.type = 'highpass';
    hpf.frequency.value = State.synth.hpf;

    // Filter Envelope (ENV AMT)
    const baseCutoff = State.synth.lpf;
    const peakCutoff = Math.min(20000, baseCutoff + (State.synth.envAmt * 10000));
    lpf.frequency.setValueAtTime(baseCutoff, time);
    lpf.frequency.linearRampToValueAtTime(peakCutoff, time + State.synth.atk);
    lpf.frequency.exponentialRampToValueAtTime(baseCutoff, time + State.synth.atk + State.synth.dec);

    // Global LFO Modulation (routing to LPF frequency)
    lfoGain.connect(lpf.detune);

    // ADSR Amplitude Envelope
    const velocity = isSequencer ? (0.12 / Math.sqrt((freq/State.synth.baseFreq) + 1)) : 0.3; // Balance sequence volume
    vca.gain.setValueAtTime(0, time);
    vca.gain.linearRampToValueAtTime(velocity, time + State.synth.atk);
    vca.gain.exponentialRampToValueAtTime(velocity * State.synth.sus, time + State.synth.atk + State.synth.dec);
    
    // Auto-release for sequencer, manual for keyboard
    if (isSequencer) {
        vca.gain.setValueAtTime(velocity * State.synth.sus, time + State.synth.atk + State.synth.dec);
        vca.gain.exponentialRampToValueAtTime(0.0001, time + State.synth.atk + State.synth.dec + State.synth.rel);
    }

    // Panning
    panner.pan.value = panX;

    // Routing
    osc.connect(lpf);
    oscDetune.connect(lpf);
    lpf.connect(hpf);
    hpf.connect(vca);
    vca.connect(panner);
    panner.connect(masterGain);

    osc.start(time);
    oscDetune.start(time);

    if (isSequencer) {
        const stopTime = time + State.synth.atk + State.synth.dec + State.synth.rel + 0.1;
        osc.stop(stopTime);
        oscDetune.stop(stopTime);
    }

    const voice = { osc, oscDetune, gain: vca, isSequencer };
    activeVoices.push(voice);
    
    // Cleanup inactive
    setTimeout(() => { activeVoices = activeVoices.filter(v => v !== voice); }, (State.synth.atk + State.synth.dec + State.synth.rel + 0.2) * 1000);
    
    return voice;
}

// ==========================================
// SEQUENCER SCHEDULING & LOGIC
// ==========================================
function updateSequenceData() {
    State.beatsArray =[];
    for (let i = 0; i < State.tracksCount; i++) {
        let n = i + State.offset;
        let beats = 1;
        switch(State.algo) {
            case 'linear': beats = n + 1; break;
            case 'evens': beats = (n + 1) * 2; break;
            case 'odds': beats = (n * 2) + 1; break;
            case 'primes': beats = Primes[n % Primes.length]; break;
        }
        State.beatsArray.push(beats);
    }
    // Base cycle duration based on 4 "beats" per cycle. 
    State.cycleDuration = (60 / State.bpm) * 4; 
}

function schedule() {
    if (!State.isPlaying) return;
    let currentTime = audioCtx.currentTime;
    let lookahead = 0.1; 

    for (let i = 0; i < State.tracksCount; i++) {
        let beats = State.beatsArray[i];
        let interval = State.cycleDuration / beats;

        while (State.nextNoteTimes[i] < currentTime + lookahead) {
            // Harmonic spacing for sequence
            const freq = State.synth.baseFreq * (i + 1);
            const panX = (i / (State.tracksCount - 1)) * 1.6 - 0.8;
            
            playSynthNote(freq, State.nextNoteTimes[i], panX, true);
            State.nextNoteTimes[i] += interval;
        }
    }
    setTimeout(schedule, 25);
}

// ==========================================
// VISUAL RENDERER
// ==========================================
function draw() {
    requestAnimationFrame(draw);
    ctx.fillStyle = '#141414';
    ctx.fillRect(0, 0, width, height);

    if (!State.isPlaying || !audioCtx) return;

    const elapsedTime = audioCtx.currentTime - State.startTime;
    const cycleProgress = (elapsedTime % State.cycleDuration) / State.cycleDuration;
    const lineX = cycleProgress * width;
    
    const numTracks = State.tracksCount;
    const trackHeight = height / numTracks;
    const PI2 = Math.PI * 2;
    const defaultRadius = Math.max(1, trackHeight * 0.2);

    // Faint Track Guidelines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < numTracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
    }
    ctx.stroke();

    // Batch Draw Dots
    ctx.fillStyle = 'rgba(255, 255, 255, 0.15)';
    ctx.beginPath();
    
    let activeDots =[]; 

    for (let i = 0; i < numTracks; i++) {
        const y = i * trackHeight + trackHeight / 2;
        const beats = State.beatsArray[i];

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

    // Render Glowing Dots
    for (let i=0; i < activeDots.length; i++) {
        let dot = activeDots[i];
        let brightness, radius;

        if (dot.dist >= 0) {
            const intensity = 1 - (dot.dist / (width * 0.04));
            brightness = 0.15 + 0.85 * Math.pow(intensity, 2);
            radius = trackHeight * (0.2 + 0.4 * intensity);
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

// ==========================================
// TRANSPORT & UI EVENT BINDINGS
// ==========================================

function updateBpmUI() {
    // Format to "000.00"
    let str = parseFloat(State.bpm).toFixed(2);
    if (State.bpm < 10) str = "00" + str;
    else if (State.bpm < 100) str = "0" + str;
    bpmInput.value = str;
    updateSequenceData();
}

function adjustBpm(amount) {
    State.bpm = Math.max(1, Math.min(999, State.bpm + amount));
    updateBpmUI();
}

function togglePlay() {
    initAudio();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    
    State.isPlaying = !State.isPlaying;
    iconPlay.style.display = State.isPlaying ? 'none' : 'block';
    iconStop.style.display = State.isPlaying ? 'block' : 'none';

    if (State.isPlaying) {
        State.startTime = audioCtx.currentTime + 0.05;
        for (let i = 0; i < State.tracksCount; i++) {
            State.nextNoteTimes[i] = State.startTime;
        }
        schedule();
        draw();
    } else {
        // Kill sequencer voices when stopped
        activeVoices.filter(v => v.isSequencer).forEach(v => {
            try { v.gain.gain.cancelScheduledValues(audioCtx.currentTime); v.gain.gain.setValueAtTime(0, audioCtx.currentTime); } catch(e){}
        });
    }
}

// Transport
btnPlayStop.addEventListener('click', togglePlay);
document.getElementById('bpm-coarse-down').addEventListener('click', () => adjustBpm(-10));
document.getElementById('bpm-fine-down').addEventListener('click', () => adjustBpm(-1));
document.getElementById('bpm-fine-up').addEventListener('click', () => adjustBpm(1));
document.getElementById('bpm-coarse-up').addEventListener('click', () => adjustBpm(10));
bpmInput.addEventListener('change', (e) => {
    let val = parseFloat(e.target.value);
    if (!isNaN(val)) { State.bpm = val; updateBpmUI(); }
});

// Spacebar Hotkey
window.addEventListener('keydown', (e) => {
    // Prevent triggering if typing in BPM input
    if (e.code === 'Space' && document.activeElement !== bpmInput) {
        e.preventDefault();
        togglePlay();
    }
});

// Sequencer Adjustments
document.getElementById('seq-algo').addEventListener('change', e => { State.algo = e.target.value; updateSequenceData(); });
document.getElementById('seq-tracks').addEventListener('input', e => {
    State.tracksCount = parseInt(e.target.value);
    valTracks.textContent = State.tracksCount;
    updateSequenceData();
    // Re-initialize arrays safely without crashing scheduler
    const newTimes =[];
    let ct = audioCtx ? audioCtx.currentTime : 0;
    for(let i=0; i<State.tracksCount; i++) newTimes[i] = State.nextNoteTimes[i] || ct;
    State.nextNoteTimes = newTimes;
});
document.getElementById('seq-offset').addEventListener('input', e => {
    State.offset = parseInt(e.target.value);
    valOffset.textContent = State.offset;
    updateSequenceData();
});

// Synth Adjustments Setup
function updateAudioParams() {
    State.synth.wave = document.getElementById('syn-wave').value;
    State.synth.poly = document.getElementById('syn-poly').value;
    State.synth.baseFreq = parseFloat(document.getElementById('syn-osc').value);
    State.synth.modDetune = parseFloat(document.getElementById('syn-mod').value);
    
    // Scale slider values to usable ranges
    State.synth.atk = document.getElementById('syn-atk').value / 100 * 2; // up to 2 sec
    State.synth.dec = document.getElementById('syn-dec').value / 100 * 2;
    State.synth.sus = document.getElementById('syn-sus').value / 100;
    State.synth.rel = document.getElementById('syn-rel').value / 100 * 5; // up to 5 sec

    State.synth.lpf = parseFloat(document.getElementById('syn-lpf').value);
    State.synth.hpf = parseFloat(document.getElementById('syn-hpf').value);
    State.synth.envAmt = document.getElementById('syn-env').value / 100;

    State.synth.lfoRate = parseFloat(document.getElementById('syn-lfo-rate').value);
    State.synth.lfoDepth = parseFloat(document.getElementById('syn-lfo-depth').value);
    State.synth.vol = parseFloat(document.getElementById('syn-vol').value) / 100;

    if (lfo && lfoGain) {
        lfo.frequency.value = State.synth.lfoRate;
        lfoGain.gain.value = State.synth.lfoDepth * 100; // Modulate freq by up to 10,000Hz
    }
    if (masterGain) masterGain.gain.value = State.synth.vol;
}

// Bind all synth sliders
document.querySelectorAll('.synth-grid input, .synth-grid select').forEach(el => {
    el.addEventListener('input', updateAudioParams);
});

// ==========================================
// COMPUTER KEYBOARD PLAYBACK
// ==========================================
const keyMap = {
    'KeyA': 0, 'KeyW': 1, 'KeyS': 2, 'KeyE': 3, 'KeyD': 4, 'KeyF': 5,
    'KeyT': 6, 'KeyG': 7, 'KeyY': 8, 'KeyH': 9, 'KeyU': 10, 'KeyJ': 11
};
const activeKeys = {};

window.addEventListener('keydown', e => {
    if (document.activeElement === bpmInput) return;
    if (keyMap[e.code] !== undefined && !activeKeys[e.code]) {
        initAudio();
        // Calculate standard equal temperament scale starting at C3 (130.81Hz)
        const noteIndex = keyMap[e.code];
        const freq = 130.81 * Math.pow(2, noteIndex / 12);
        
        activeKeys[e.code] = playSynthNote(freq, audioCtx.currentTime, 0, false);
    }
});

window.addEventListener('keyup', e => {
    if (activeKeys[e.code]) {
        const voice = activeKeys[e.code];
        const time = audioCtx.currentTime;
        // Trigger manual release phase
        try {
            voice.gain.gain.cancelScheduledValues(time);
            voice.gain.gain.setValueAtTime(voice.gain.gain.value, time);
            voice.gain.gain.exponentialRampToValueAtTime(0.0001, time + State.synth.rel);
        } catch(err) {}
        delete activeKeys[e.code];
    }
});

// Boot Setup
updateSequenceData();
draw(); // Draw initial static frame