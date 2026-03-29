const videoElement = document.getElementById('input-video');
const canvasElement = document.getElementById('output-canvas');
const canvasCtx = canvasElement.getContext('2d');

const startBtn = document.getElementById('start-btn');
const stopBtn = document.getElementById('stop-btn');
const statusBadge = document.getElementById('status-badge');
const eyeStateEl = document.getElementById('eye-state');
const timeClosedEl = document.getElementById('time-closed');
const progressFill = document.getElementById('progress-fill');

let isTracking = false;
let cameraInit = null;
let eyesClosedStart = null;
let isAlarmPlaying = false;
let progressIntervalId = null;
let frameIntervalId = null;

// YouTube IFrame API Setup
let ytPlayer;

function loadYouTubeAPI() {
    const tag = document.createElement('script');
    tag.src = "https://www.youtube.com/iframe_api";
    const firstScriptTag = document.getElementsByTagName('script')[0];
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
}

// Fixed global callback for YouTube API
window.onYouTubeIframeAPIReady = function() {
    ytPlayer = new YT.Player('youtube-player', {
        height: '1',
        width: '1',
        videoId: 'hXMjKVKO18g', // User's requested video
        playerVars: {
            'playsinline': 1,
            'controls': 0,
            'autoplay': 0,
            'origin': window.location.origin
        },
        events: {
            'onReady': (event) => {
                event.target.setVolume(100);
            },
            'onStateChange': (event) => {
                // If video ends, replay it automatically
                if (event.data === YT.PlayerState.ENDED) {
                    event.target.seekTo(0);
                    event.target.playVideo();
                }
            },
            'onError': (event) => {
                console.error("YouTube Error:", event.data);
                if (event.data === 150 || event.data === 101) {
                    alert('YouTube Error: या गाण्याच्या मालकाने बाहेरील वेबसाईटवर प्ले करण्याची परवानगी दिलेली नाही. कृपया दुसरे एखादे video ID द्या!');
                }
            }
        }
    });
};

loadYouTubeAPI();

// Unlock YouTube Audio (Triggered by user click)
function unlockAudio() {
    if (ytPlayer && typeof ytPlayer.mute === 'function') {
        ytPlayer.mute(); // Mute for guaranteed playback initialization
        ytPlayer.playVideo();
        setTimeout(() => {
            ytPlayer.pauseVideo();
            ytPlayer.unMute();
            ytPlayer.seekTo(0);
        }, 300);
    }
}

// MediaPipe FaceMesh Setup
const faceMesh = new FaceMesh({locateFile: (file) => {
  return `https://cdn.jsdelivr.net/npm/@mediapipe/face_mesh/${file}`;
}});

faceMesh.setOptions({
  maxNumFaces: 1,
  refineLandmarks: true, // Needed for detailed eye landmarks
  minDetectionConfidence: 0.6,
  minTrackingConfidence: 0.6
});

// Calculate distance between two points
function getDist(p1, p2) {
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
}

// Calculate Eye Aspect Ratio (EAR)
function calcEAR(landmarks, indices) {
    const top = landmarks[indices[0]];
    const bottom = landmarks[indices[1]];
    const left = landmarks[indices[2]];
    const right = landmarks[indices[3]];

    const vertical = getDist(top, bottom);
    const horizontal = getDist(left, right);

    return vertical / horizontal;
}

faceMesh.onResults(onResults);

function onResults(results) {
    // Only update Canvas if Tracking is explicitly enabled
    if(!isTracking) return;
    
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    
    // CSS `transform: scaleX(-1)` handles the mirroring, so just draw normally
    canvasCtx.drawImage(results.image, 0, 0, canvasElement.width, canvasElement.height);

    if (results.multiFaceLandmarks && results.multiFaceLandmarks.length > 0) {
        statusBadge.innerHTML = `<span class="pulse-dot"></span> Face Detected`;
        statusBadge.className = "status-badge active";
        
        const landmarks = results.multiFaceLandmarks[0];

        // FaceMesh Left Eye
        const leftEyeEAR = calcEAR(landmarks, [159, 145, 133, 33]);
        
        // FaceMesh Right Eye
        const rightEyeEAR = calcEAR(landmarks, [386, 374, 362, 263]);
        
        const avgEAR = (leftEyeEAR + rightEyeEAR) / 2;
        const EAR_THRESHOLD = 0.20; 

        checkEyes(avgEAR < EAR_THRESHOLD);
    } else {
        statusBadge.innerHTML = `<span class="pulse-dot"></span> No Face Detected`;
        statusBadge.className = "status-badge waiting";
        checkEyes(false); 
    }
    canvasCtx.restore();
}

// Web Audio API to prevent background tab CPU/Camera suspension
let audioCtx;
let silentOscillator;
function preventTabSleep() {
    if (!audioCtx) {
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(e => console.log(e));
    }
    if (!silentOscillator) {
        silentOscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        gainNode.gain.value = 0.01; // Tiny gain
        silentOscillator.frequency.value = 20000; // Ultrasound, virtually silent
        silentOscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        silentOscillator.start();
    }
}

function stopTabSleep() {
    if (silentOscillator) {
        silentOscillator.stop();
        silentOscillator.disconnect();
        silentOscillator = null;
    }
}

// UI Update Loop (Using setInterval instead of requestAnimationFrame for background tab support)
function updateProgress() {
    if (!isTracking) return;

    if (eyesClosedStart) {
        const elapsed = Date.now() - eyesClosedStart;
        const durationSec = (elapsed / 1000).toFixed(1);
        timeClosedEl.textContent = durationSec;
        
        let progress = (elapsed / 10000) * 100;
        if (progress > 100) progress = 100;
        
        progressFill.style.width = `${progress}%`;
        
        if (progress >= 100) {
            progressFill.style.backgroundColor = 'var(--danger)';
            progressFill.style.boxShadow = '0 0 15px var(--danger-glow)';
        } else {
            progressFill.style.backgroundColor = 'var(--warning)';
            progressFill.style.boxShadow = '0 0 15px rgba(255, 184, 0, 0.4)';
        }
    } else {
        timeClosedEl.textContent = "0.0";
        progressFill.style.width = "0%";
    }
}

function checkEyes(isClosed) {
    if (isClosed) {
        eyeStateEl.textContent = "Closed";
        eyeStateEl.className = "stat-value text-danger";
        
        if (!eyesClosedStart) {
            eyesClosedStart = Date.now();
        }

        const closedDuration = Date.now() - eyesClosedStart;
        if (closedDuration >= 10000) { // 10 seconds limit
            if (!isAlarmPlaying) {
                if (ytPlayer && typeof ytPlayer.playVideo === 'function') {
                    ytPlayer.playVideo();
                }
                isAlarmPlaying = true;
            }
        }
    } else {
        eyeStateEl.textContent = "Open";
        eyeStateEl.className = "stat-value text-success";
        eyesClosedStart = null;
        
        // Pause audio immediately when eyes are opened
        if (isAlarmPlaying) {
            if (ytPlayer && typeof ytPlayer.pauseVideo === 'function') {
                ytPlayer.pauseVideo();
            }
            isAlarmPlaying = false;
        }
    }
}

// Event Listeners
startBtn.addEventListener('click', async () => {
    unlockAudio();
    preventTabSleep(); // Keep tab alive when minimized/background
    
    startBtn.disabled = true;
    stopBtn.disabled = false;
    statusBadge.innerHTML = `<span class="pulse-dot"></span> Starting camera...`;
    statusBadge.className = "status-badge waiting";
    isTracking = true;

    if (!cameraInit) {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { width: 640, height: 480 }
            });
            videoElement.srcObject = stream;
            
            // Wait for video to actually start playing to size canvas
            await new Promise((resolve) => {
                videoElement.onloadedmetadata = () => {
                    canvasElement.width = videoElement.videoWidth;
                    canvasElement.height = videoElement.videoHeight;
                    resolve();
                };
            });
            await videoElement.play();

            cameraInit = {
                stop: () => {
                    stream.getTracks().forEach(track => track.stop());
                    videoElement.srcObject = null;
                }
            };
            
        } catch (error) {
            console.error("Camera error:", error);
            statusBadge.innerHTML = `<span class="pulse-dot"></span> Camera Access Denied`;
            statusBadge.className = "status-badge error";
            isTracking = false;
            startBtn.disabled = false;
            stopBtn.disabled = true;
            return;
        }
    }
    
    // Instead of using CameraUtils (which pauses in background), use setInterval (Max 1 FPS limit in background tab)
    frameIntervalId = setInterval(async () => {
        if (isTracking && videoElement.readyState >= 2) {
            await faceMesh.send({image: videoElement});
        }
    }, 150); // ~7 FPS is more than enough to detect eyes and saves CPU
    
    progressIntervalId = setInterval(updateProgress, 100);
});

stopBtn.addEventListener('click', () => {
    isTracking = false;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    statusBadge.innerHTML = `<span class="pulse-dot"></span> Camera Offline`;
    statusBadge.className = "status-badge waiting";
    
    eyeStateEl.textContent = "Awaiting";
    eyeStateEl.className = "stat-value text-muted";
    timeClosedEl.textContent = "0.0";
    progressFill.style.width = "0%";
    
    stopTabSleep();

    if (cameraInit) {
        cameraInit.stop();
        cameraInit = null;
    }
    
    if (isAlarmPlaying) {
        if (ytPlayer && typeof ytPlayer.pauseVideo === 'function') {
            ytPlayer.pauseVideo();
            if (typeof ytPlayer.seekTo === 'function') {
                ytPlayer.seekTo(0);
            }
        }
        isAlarmPlaying = false;
    }
    
    eyesClosedStart = null;
    
    clearInterval(progressIntervalId);
    clearInterval(frameIntervalId);
    
    setTimeout(() => {
        canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    }, 100);
});
