import { verificationFlow } from './quantum-verification-flow.js';
const TAU = 2 * Math.PI;
const ease = (value, target, rate) => value + (target - value) * rate;
const fract = value => value - Math.floor(value);
const STRANDS = ['classical', 'postQuantum'];
const PARTICLES = Array.from({ length: 72 }, (_, i) => ({
  angle: i * 2.39996, spread: Math.sqrt(fract(i * .618 + .19)),
  height: fract(i * .413 + .31) - .5, size: .45 + fract(i * .293) * 1.1
}));

export class QuantumHelix {
  constructor(canvas, signal) {
    this.canvas = canvas;
    this.motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.frame = null;
    this.time = 0;
    this.state = 'idle';
    this.results = {};
    this.trustedMatch = false;
    this.trustedSince = null;
    this.light = [.54, .58, .34];
    this.pulses = [];
    this.observer = new ResizeObserver(() => this.resize());
    this.canvas.dataset.motion = 'paused';
    this.canvas.dataset.phase = 'idle';
    this.motion.addEventListener('change', () => this.syncMotion(), { signal });
    document.addEventListener('visibilitychange', () => this.syncMotion(), { signal });
    signal.addEventListener('abort', () => {
      this.setVisible(false);
      this.disposed = true;
    }, { once: true });
  }

  setVisible(visible) {
    if (this.disposed || this.visible === visible) return;
    this.visible = visible;
    if (visible) {
      this.observer.observe(this.canvas);
      this.resize();
    } else {
      this.observer.disconnect();
      this.syncMotion();
      this.context = null;
      this.canvas.width = this.canvas.height = 0;
      this.pulses = [];
      this.trustedSince = null;
    }
  }

  resize() {
    if (!this.visible) return;
    const { width, height } = this.canvas.getBoundingClientRect();
    this.width = width;
    this.height = height;
    if (width > 0 && height > 0) {
      this.compact = width < 470;
      const dpr = Math.min(devicePixelRatio || 1, this.compact ? 1.35 : 1.75);
      this.canvas.width = Math.round(width * dpr);
      this.canvas.height = Math.round(height * dpr);
      this.context ??= this.canvas.getContext('2d');
      this.context?.setTransform(dpr, 0, 0, dpr, 0, 0);
      const style = getComputedStyle(this.canvas);
      this.colors = ['--text-primary', '--accent', '--text-secondary', '--life-health'].map(token => style.getPropertyValue(token).trim());
    }
    this.syncMotion();
  }

  setState(state, results = {}) {
    if(state==='verified'&&this.state!=='verified')this.flowStarted=performance.now();
    if(state!=='verified')this.flowStarted=null;
    this.state = state;
    this.results = { ...results };
    if (state !== 'verified') this.setTrustedMatch(false);
    if (state === 'loading' || state === 'idle') this.pulses = [];
    if (state !== 'loading') this.canvas.dataset.phase = state;
    this.paintStill();
  }

  setTrustedMatch(matched) {
    const trusted = matched && this.state === 'verified';
    if (trusted === this.trustedMatch) return;
    this.trustedMatch = trusted;
    this.trustedSince = trusted && this.visible && !document.hidden && !this.motion.matches ? this.time : null;
    this.canvas.toggleAttribute('data-trusted-match', trusted);
    this.paintStill();
  }

  verificationStep({ phase, valid }) {
    if (valid !== undefined) this.results[phase] = valid;
    else {
      this.canvas.dataset.phase = phase;
      if (this.visible && !document.hidden && !this.motion.matches) {
        const previous = this.pulses.at(-1)?.start ?? this.time - .2;
        // Space the visual waves so fast cryptographic checks can still be distinguished.
        this.pulses.push({ phase, start: Math.max(this.time, previous + .13) });
      }
    }
    this.paintStill();
  }

  syncMotion() {
    const ready = this.visible && !document.hidden && this.width > 0 && this.height > 0 && this.context;
    if (!ready || this.motion.matches) {
      cancelAnimationFrame(this.frame);
      this.frame = null;
      this.lastFrame = null;
      this.canvas.dataset.motion = ready ? 'still' : 'paused';
      if (ready) this.paintStill();
      return;
    }
    this.canvas.dataset.motion = 'running';
    if (this.frame === null) this.frame = requestAnimationFrame(this.tick);
  }

  tick = now => {
    this.frame = requestAnimationFrame(this.tick);
    if (this.lastFrame != null && this.compact && now - this.lastFrame < 28) return;
    const step = this.lastFrame == null ? 0 : Math.min(.05, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.time += step;
    this.paint(step, false);
  };

  paintStill() {
    if (this.visible && !document.hidden && this.context && this.motion.matches) this.paint(0, true);
  }

  shape(progress, strand, time) {
    const { width, height } = this;
    const radius = Math.min(width * .26, height * .32);
    const angle = TAU * (2.12 * progress + .1) + time * .48 + strand * Math.PI;
    const envelope = .86 + .14 * Math.sin(progress * Math.PI);
    const z = Math.sin(angle) * envelope;
    const perspective = 1 / (1 - z * .15);
    const y = (progress - .5) * height * .86;
    return {
      x: width * .5 + (Math.cos(angle) * radius * envelope + Math.sin(progress * 5 + time * .42) * radius * .1 - y * .21) * perspective,
      y: height * .5 + (y + z * radius * .21) * perspective,
      z
    };
  }

  paint(step, still) {
    const { context: ctx, width, height } = this;
    const time = still ? 0 : this.time;
    const targets = STRANDS.map(phase => this.state === 'verified' ? .92 :
      this.results[phase] === false ? .25 : this.results[phase] === true ? .63 : .54);
    targets.push(this.state === 'verified' ? .67 : this.state === 'error' ? .23 : .36);
    this.light = targets.map((target, i) => ease(this.light[i], target, still ? 1 : step * 4));
    ctx.clearRect(0, 0, width, height);
    this.drawField(time);

    const geometry = STRANDS.map((_, strand) =>
      Array.from({ length: 73 }, (_, i) => this.shape(i / 72, strand, time)));
    this.drawStrands(geometry, false);
    this.drawRungs(geometry);
    this.drawStrands(geometry, true);
    this.drawVerificationFlow(geometry,still);
    if (!still) {
      this.drawPulses(time);
      this.drawTrustedSweep(geometry, time);
    }
    ctx.globalAlpha = 1;
  }

  drawVerificationFlow(geometry,still) {
    const flow=verificationFlow(this.state==='verified'&&this.flowStarted!=null?(performance.now()-this.flowStarted)/1000:-1,still);
    if(!flow.strength)return;
    const ctx=this.context;ctx.strokeStyle=this.colors[3]||'#86dba1';ctx.lineWidth=2.2;
    for(const strand of geometry)for(let i=1;i<strand.length;i++){
      const axis=(i-.5)/(strand.length-1),distance=2*Math.min(axis,1-axis);
      if(distance>flow.progress)continue;
      const a=strand[i-1],b=strand[i];ctx.globalAlpha=flow.strength*(.65+.35*Math.exp(-Math.pow((distance-flow.progress)*20,2)));
      ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
      if(flow.pulse&&Math.abs(axis-.5)<.055)this.glow(b,2.8,this.colors[3]||'#86dba1',flow.pulse*.7);
    }
  }

  drawField(time) {
    const { context: ctx, width, height, colors } = this;
    ctx.strokeStyle = colors[2];
    ctx.lineWidth = .65;
    for (const [radius, tilt, opacity] of [[.33, -.54, .18], [.41, -.54, .09], [.37, .53, .10]]) {
      ctx.globalAlpha = opacity;
      ctx.beginPath();
      ctx.ellipse(width * .5, height * .51, width * radius, height * .245, tilt, 0, TAU);
      ctx.stroke();
    }
    for (let i = 0; i < (this.compact ? 32 : PARTICLES.length); i++) {
      const particle = PARTICLES[i];
      const angle = particle.angle + time * .09;
      const depth = Math.sin(angle);
      const x = width * .5 + Math.cos(angle) * width * .46 * particle.spread;
      const y = height * (.5 + particle.height * .9) + depth * 14 + Math.cos(time * .65 + i) * 4;
      this.dot(x, y, particle.size, colors[i % 3 ? 2 : 1], .05 + (depth + 1) * .10);
    }
  }

  drawStrands(geometry, front) {
    const { context: ctx, colors } = this;
    for (const [strand, points] of geometry.entries()) {
      ctx.strokeStyle = colors[strand];
      for (let i = 1; i < points.length; i++) {
        const previous = points[i - 1], point = points[i];
        const depth = (previous.z + point.z + 2) / 4;
        if ((depth >= .5) !== front) continue;
        ctx.globalAlpha = this.light[strand] * (.13 + depth * .49);
        ctx.lineWidth = .65 + depth * 1.05;
        ctx.beginPath();
        ctx.moveTo(previous.x, previous.y);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
      }
      const spacing = this.compact ? 8 : 6;
      for (let i = 0; i < points.length; i += spacing) {
        const point = points[i], depth = (point.z + 1) / 2;
        if ((depth >= .5) !== front) continue;
        this.glow(point, 1.1 + depth * 1.55, colors[strand], this.light[strand] * (.31 + depth * .63));
      }
    }
  }

  drawRungs(geometry) {
    const { context: ctx, colors } = this;
    const [left, right] = geometry;
    const spacing = this.compact ? 6 : 4;
    ctx.strokeStyle = this.trustedMatch ? colors[3] : colors[1];
    ctx.lineWidth = .8;
    for (let i = spacing; i < left.length - spacing; i += spacing) {
      const a = left[i], b = right[i], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      const shimmer = .8 + Math.cos(this.time * 1.4 - i * .24) * .2;
      ctx.globalAlpha = this.light[2] * shimmer;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(x + (b.z - a.z) * 3, y + 5, b.x, b.y);
      ctx.stroke();
      if (i % (spacing * 2) === 0) this.dot(x, y + 2, .9, ctx.strokeStyle, this.light[2] * .6);
    }
  }

  drawPulses(time) {
    const { context: ctx, colors } = this;
    this.pulses = this.pulses.filter(pulse => time - pulse.start < 1.05);
    for (let strand = 0; strand < STRANDS.length; strand++) {
      const ambient = fract(time * .16 + strand * .51);
      this.travel(ambient, strand, time, this.light[strand] * .50);
    }
    for (const { phase, start } of this.pulses) {
      const progress = (time - start) / 1.05;
      if (progress < 0) continue;
      if (phase !== 'binding') {
        this.travel(progress, STRANDS.indexOf(phase), time, .95);
        continue;
      }
      const a = this.shape(progress, 0, time), b = this.shape(progress, 1, time);
      const fade = Math.sin(progress * Math.PI);
      ctx.strokeStyle = colors[1];
      ctx.globalAlpha = fade * .65;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo((a.x + b.x) / 2, (a.y + b.y) / 2 + 5, b.x, b.y);
      ctx.stroke();
    }
  }

  drawTrustedSweep(geometry, time) {
    if (this.trustedSince === null) return;
    const head = (time - this.trustedSince) / 1.5;
    if (head >= 1.22) {
      this.trustedSince = null;
      return;
    }
    const { context: ctx, colors } = this;
    ctx.strokeStyle = colors[3];
    ctx.lineWidth = 2.8;
    for (const strand of geometry) {
      const last = strand.length - 1;
      for (let i = Math.max(1, Math.ceil((head - .22) * last)); i <= Math.min(last, Math.floor(head * last)); i++) {
        const from = strand[i - 1], to = strand[i];
        ctx.globalAlpha = .92 * (1 - (head - i / last) / .22);
        ctx.beginPath();
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      }
    }
  }

  travel(progress, strand, time, strength) {
    const fade = Math.min(progress * 8, (1 - progress) * 8, 1);
    for (let i = 5; i >= 0; i--) {
      const position = progress - i * .009;
      if (position < 0) continue;
      this.glow(this.shape(position, strand, time), 2.8 - i * .32,
        this.colors[strand], strength * fade * (1 - i * .15));
    }
  }

  glow(point, size, color, alpha) {
    this.dot(point.x, point.y, size * 3.2, color, alpha * .08);
    this.dot(point.x, point.y, size * 1.8, color, alpha * .18);
    this.dot(point.x, point.y, size, color, alpha);
  }

  dot(x, y, radius, color, alpha) {
    const ctx = this.context;
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha;
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, TAU);
    ctx.fill();
  }
}
