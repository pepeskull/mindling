import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.min.js';

export default class PostEffect {
  constructor(texture) {
    this.uniforms = {
      verificationTint: { value: 0 },
      time: {
        type: 'f',
        value: 0,
      },
      texture: {
        type: 't',
        value: texture,
      },
      resolution: {
        type: 'v2',
        value: new THREE.Vector2(),
      },
    };
    this.obj;
  }
  createObj() {
    // Define Geometry
    const geometry = new THREE.PlaneGeometry(2, 2);

    // Define Material
    const material = new THREE.RawShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      blending: THREE.NoBlending,
      depthWrite: false,
      vertexShader: "attribute vec3 position;\nattribute vec2 uv;\n\nvarying vec2 vUv;\n\nvoid main() {\n  vUv = uv;\n\n  gl_Position = vec4(position, 1.0);\n}\n",
      fragmentShader: "precision highp float;\n\nuniform float time;\nuniform float verificationTint;\nuniform sampler2D texture;\nuniform vec2 resolution;\n\nvarying vec2 vUv;\n\nfloat random2(vec2 c){\n  return fract(sin(dot(c.xy ,vec2(12.9898,78.233))) * 43758.5453);\n}\nfloat randomNoise(vec2 p) {\n  return (random2(p - vec2(sin(time))) * 2.0 - 1.0) * 0.04;\n}\n\nvoid main() {\n  // Convert uv to the other vec2 has a range from -1.0 to 1.0.\n  vec2 p = vUv * 2.0 - 1.0;\n  vec2 ratio = 1.0 / resolution;\n\n  // Random Noise\n  float rNoise = randomNoise(vUv);\n\n  // RGB Shift\n  float texColorR = texture2D(texture, vUv - vec2((2.0 * abs(p.x) + 1.0) * ratio.x, 0.0)).r;\n  float texColorG = texture2D(texture, vUv + vec2((2.0 * abs(p.x) + 1.0) * ratio.x, 0.0)).g;\n  float texColorB = texture2D(texture, vUv).b;\n\n  // Sum total of colors.\n  vec3 rgb = vec3(texColorR, texColorG, texColorB);\n  float alpha = clamp(max(rgb.r, max(rgb.g, rgb.b)), 0.0, 1.0);\n  vec3 color = clamp(rgb + rNoise * alpha, 0.0, 1.0);\n\n  gl_FragColor = vec4(mix(color, color * vec3(0.45, 1.0, 0.65), verificationTint), alpha);\n}\n",
    });

    // Create Object3D
    this.obj = new THREE.Mesh(geometry, material);
    this.obj.name = 'PostEffect';
  }
  resize(x, y) {
    this.uniforms.resolution.value.set(x, y);
  }
  render(time) {
    this.uniforms.time.value += time;
  }
}
