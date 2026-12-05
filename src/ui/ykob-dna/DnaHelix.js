import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.180.0/build/three.module.min.js';
const MathEx = { radians: degrees => degrees * Math.PI / 180 };

export default class DnaHelix extends THREE.Points {
  constructor() {
    // Define Geometry
    const geometry = new THREE.BufferGeometry();

    // Define attributes of the instancing geometry
    const numHelix = 6000;
    const numLineSpace = 60;
    const numLine = 100;
    const numAmount = numHelix + numLineSpace * numLine;
    const baPositions = new THREE.BufferAttribute(new Float32Array(numAmount * 3), 3);
    const baRadians = new THREE.BufferAttribute(new Float32Array(numAmount), 1);
    const baRadiuses = new THREE.BufferAttribute(new Float32Array(numAmount), 1);
    const baDelays = new THREE.BufferAttribute(new Float32Array(numAmount), 1);
    for (var i = 0; i < numHelix; i++) {
      const random = Math.random();
      const diff = {
        x: (Math.random() * 2 - 1) * random * 6,
        y: (Math.random() * 2 - 1) * random * 6,
        z: (Math.random() * 2 - 1) * random * 6,
      };
      baPositions.setXYZ(
        i,
        ((i / numHelix) * 2 - 1) * 150 + diff.x,
        diff.y,
        diff.z
      );
      baRadians.setX(i, MathEx.radians(i / numHelix * 900 + i % 2 * 180));
      baRadiuses.setX(i, 18);
      baDelays.setX(i, MathEx.radians(Math.random() * 360));
    }
    for (var j = 0; j < numLineSpace; j++) {
      const radians = MathEx.radians(j / numLineSpace * 900);
      for (var k = 0; k < numLine; k++) {
        const index = j * numLine + k + numHelix;
        const random = Math.random();
        const diff = {
          x: (Math.random() * 2 - 1) * random * 1,
          y: (Math.random() * 2 - 1) * random * 1,
          z: (Math.random() * 2 - 1) * random * 1,
        };
        baPositions.setXYZ(
          index,
          ((j / numLineSpace) * 2 - 1) * 150 + diff.x,
          diff.y,
          diff.z
        );
        baRadians.setX(index, radians);
        baRadiuses.setX(index, (k / numLine * 2 - 1) * 18);
        baDelays.setX(index, MathEx.radians(Math.random() * 360));
      }
    }
    geometry.setAttribute('position', baPositions);
    geometry.setAttribute('radian', baRadians);
    geometry.setAttribute('radius', baRadiuses);
    geometry.setAttribute('delay', baDelays);

    // Define Material
    const material = new THREE.RawShaderMaterial({
      uniforms: {
        flowProgress:{value:0},flowStrength:{value:0},flowPulse:{value:0},
        time: {
          type: 'f',
          value: 0
        },
      },
      vertexShader: "attribute vec3 position;\nattribute float radian;\nattribute float radius;\nattribute float delay;\n\nuniform mat4 projectionMatrix;\nuniform mat4 viewMatrix;\nuniform mat4 modelMatrix;\nuniform float time;\nuniform float flowProgress;\nuniform float flowStrength;\nuniform float flowPulse;\n\nvarying vec3 vColor;\n\nvoid main() {\n  // coordinate transformation\n  vec3 updatePosition = position\n    + vec3(\n      sin(time * 4.0 + delay),\n      sin(radian + time * 0.4) * (radius + sin(time * 4.0 + delay)),\n      cos(radian + time * 0.4) * (radius + sin(time * 4.0 + delay))\n      );\n  vec4 mvPosition = viewMatrix * modelMatrix * vec4(updatePosition, 1.0);\n  float distanceFromCamera = length(mvPosition.xyz);\n  float pointSize = 1000.0 / distanceFromCamera * 1.6;\n\n  vColor = vec3(0.8 - delay * 0.1, 0.6, 0.6);\n  float axis = clamp((position.x + 150.0) / 300.0, 0.0, 1.0);\n  float distanceToEnd = 2.0 * min(axis, 1.0-axis);\n  float passed = 1.0 - smoothstep(flowProgress-0.045, flowProgress+0.045, distanceToEnd);\n  if (flowProgress >= 1.0) passed = 1.0;\n  float front = exp(-pow((distanceToEnd-flowProgress)*20.0,2.0)) * (1.0-step(0.999,flowProgress));\n  float center = exp(-pow((axis-0.5)*15.0,2.0))*flowPulse;\n  vec3 green = vColor * vec3(0.45,1.0,0.65);\n  vColor = mix(vColor,green,passed*flowStrength) + vec3(0.10,0.35,0.16)*(front+center)*flowStrength;\n\n  gl_Position = projectionMatrix * mvPosition;\n  gl_PointSize = pointSize;\n}\n",
      fragmentShader: "precision highp float;\n\nvarying vec3 vColor;\n\nvoid main() {\n  // Convert PointCoord to the other vec2 has a range from -1.0 to 1.0.\n  vec2 p = gl_PointCoord * 2.0 - 1.0;\n\n  // Draw circle\n  float radius = length(p);\n  float opacity1 = (1.0 - smoothstep(0.5, 0.7, radius));\n  float opacity2 = smoothstep(0.8, 1.0, radius) * (1.0 - smoothstep(1.0, 1.2, radius));\n\n  gl_FragColor = vec4(vColor, (opacity1 + opacity2) * 0.5);\n}\n",
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });

    // Create Object3D
    super(geometry, material);
    this.name = 'DNA Herix';
  }
  render(time) {
    this.material.uniforms.time.value += time;
  }
}
