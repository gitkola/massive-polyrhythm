# 🌌 Massive Polyrhythm Sequencer & Synthesizer

A high-performance, browser-based polyrhythm generator and harmonic synthesizer. This project leverages the **Web Audio API** for sample-accurate scheduling and **HTML5 Canvas** for rendering thousands of animated particles at a smooth 60+ FPS. 

Designed with a native mobile-first philosophy, it features a fully modular synthesizer architecture, mathematical sequencing algorithms, and persistent state management.

## 📸 Overview

![Screenshot](./iphone.png)
![Screenshot](./chrome.png)

## ✨ Features

### 🎹 Audio Engine & Synthesizer
* **Sample-Accurate Scheduler:** Uses a "Lookahead" Web Audio scheduler to queue notes entirely independently of frame rates, guaranteeing zero jitter and perfect timing even under heavy CPU load.
* **Harmonic Voicing:** Notes are pitched according to the harmonic series, creating massive, naturally consonant soundscapes when multiple tracks align.
* **Rich Synthesizer Architecture:**
  * **Oscillators:** Custom Pluck, Sine, Triangle, Square, Sawtooth. Includes a secondary oscillator for Detune thickness.
  * **Envelopes:** Independent ADSR (Attack, Decay, Sustain, Release) envelopes for both Amplitude (VCA) and Filter (VCF).
  * **Filters:** Configurable Low-Pass (LPF) and High-Pass (HPF) filters with Envelope Amount modulation.
  * **LFO:** Global Low-Frequency Oscillator mapped to filter cutoff for sweeping modulations.
  * **Dynamics:** Master bus features a built-in compressor to prevent clipping when up to 100 voices play simultaneously.

### 🌀 Visualizer & Rendering
* **High-Performance Canvas:** Utilizes path-batching mathematics to render thousands of track nodes in a single draw call, only isolating active nodes for expensive glow/shadow operations.
* **Real-time Waveform Histogram:** A resizable top-panel visualizer plotting the RMS audio output level over an adjustable historical time window.

### 📱 UI / UX
* **Native App Feel:** Strict CSS rules (`touch-action`, `user-select`, `overscroll-behavior`) prevent zooming, pull-to-refresh, and text highlighting on mobile devices. Supports viewport "Safe Areas" for modern smartphones.
* **Algorithmic Sequencing:** Generate rhythms using Linear (1, 2, 3), Evens (2, 4, 6), Odds (1, 3, 5), or Prime numbers (2, 3, 5, 7).
* **Preset Management:** Save, load, and delete custom synth and sequence configurations. Saves automatically to `localStorage` and boots with your last used preset.
* **Precision Controls:** UI includes range sliders coupled with direct number inputs and `+`/`-` micro-adjustment buttons.

## 🚀 Quick Start

This project requires **no build tools, bundlers, or dependencies**. It runs entirely on vanilla HTML, CSS, and JavaScript.

1. Clone or download this repository.
2. Ensure all three files (`index.html`, `style.css`, `script.js`) are in the same folder.
3. Open `index.html` in any modern web browser.
   *(Note: For the best experience and to bypass strict browser autoplay policies, you may want to serve the directory using a local web server like VSCode's Live Server, or `python -m http.server`).*

## ⌨️ Keyboard Shortcuts

* **Spacebar**: Play / Pause the sequencer.
* **A, W, S, E, D, F, T, G, Y, H, U, J**: Play the synthesizer manually using your computer keyboard (mapped to a standard C3 piano layout).

## 🛠️ Technical Architecture

* **The Lookahead Scheduler:** Audio timing on the web cannot rely on `setInterval` or `requestAnimationFrame`. Instead, this app runs a fast loop (`25ms`) that looks `100ms` into the future. Any notes falling into that window are scheduled directly onto the audio hardware's high-resolution clock.
* **Mobile Audio Unlocking:** Browsers (especially Safari on iOS) block audio contexts until a user interaction occurs. The app includes a silent-buffer unlocker bound to the first `touchstart` or `click` event to securely wake up the audio context.
* **Two-Way Data Binding:** The UI uses a lightweight vanilla JS data-binding implementation (`data-bind="property"`) to keep the visual sliders, number inputs, and internal audio state perfectly synchronized.
