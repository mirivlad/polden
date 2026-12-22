import * as THREE from "three";

// A camera-relative key and reflected light keep the back of a rotated part readable.
function studioLights(scene,camera){
 scene.add(camera,new THREE.HemisphereLight(0xfffcf6,0xc0cfe2,.90));
 function light(color,power,x,y,z){
  const source=new THREE.DirectionalLight(color,power);
  source.position.set(x,y,z);
  camera.add(source,source.target);
 }
 light(0xfff9f0,2.7,-5,5,4);
 light(0xe4f0ff,.48,4,1,1.3);
 light(0xffffff,1.55,-1,3,-4);
}

export function partColor(rgb){
 return rgb?new THREE.Color().setRGB(...rgb.slice(0,3),THREE.SRGBColorSpace):new THREE.Color(0x9cadbd);
}

// Orthographic depth is linear. Sample nearby solids in view space, excluding
// sketches, annotations and selected edges from the contact shading.
export function studioRenderer(renderer,scene,camera){
 studioLights(scene,camera);
 const depth=new THREE.WebGLRenderTarget(1,1,{depthTexture:new THREE.DepthTexture(1,1)});
 const depthMaterial=new THREE.MeshDepthMaterial({side:THREE.DoubleSide});
 const size=new THREE.Vector2(),scale={value:1};
 function mesh(geometry,color){
  const material=new THREE.MeshPhongMaterial({color,specular:0x747c87,shininess:30,side:THREE.DoubleSide,
   polygonOffset:true,polygonOffsetFactor:1,polygonOffsetUnits:1});
  material.onBeforeCompile=shader=>{
   shader.uniforms.cadDepth={value:depth.depthTexture};
   shader.uniforms.cadSize={value:size};
   shader.uniforms.cadScale=scale;
   shader.fragmentShader=`
    uniform sampler2D cadDepth;
    uniform vec2 cadSize;
    uniform float cadScale;
   `+shader.fragmentShader.replace("#include <opaque_fragment>",`
    float shade=0.0;
    vec2 axis=vec2(1.0,0.0);
    for(int i=0;i<16;i++){
     float r=2.0+float(i*i)*0.13;
     vec2 offset=round(axis*r);
     vec2 uv=(gl_FragCoord.xy+offset)/cadSize;
     float z=texture2D(cadDepth,uv).x;
     vec3 delta=vec3(offset,(gl_FragCoord.z-z)*cadScale);
     float d=length(delta);
     if(z<1.0)shade+=max(0.0,dot(normal,delta)/d-0.09)*(1.0-smoothstep(8.0,48.0,d));
     axis=mat2(-0.73737,0.67549,-0.67549,-0.73737)*axis;
    }
    // Broad studio reflections make a cylindrical wall legible even at a small scale.
    vec3 reflection=reflect(vec3(0.,0.,-1.),normal);
    float strip=dot(reflection,normalize(vec3(0.87,0.22,0.45)));
    float rim=1.0-clamp(normal.z,0.0,1.0);
    outgoingLight+=vec3(.85,.93,1.)*(.22*smoothstep(.945,1.,strip)+.08*rim*rim);
    outgoingLight*=max(0.30,1.0-shade*0.14);
    #include <opaque_fragment>
   `);
  };
  const solid=new THREE.Mesh(geometry,material);
  solid.layers.enable(1);
  return solid;
 }
 function render(){
  renderer.getDrawingBufferSize(size);
  depth.setSize(size.x,size.y);
  scale.value=(camera.far-camera.near)*size.y*camera.zoom/(camera.top-camera.bottom);
  camera.layers.set(1);
  scene.overrideMaterial=depthMaterial;
  renderer.setRenderTarget(depth);
  renderer.render(scene,camera);
  renderer.setRenderTarget(null);
  camera.layers.set(0);
  scene.overrideMaterial=null;
  renderer.render(scene,camera);
 }
 return {mesh,render};
}
export function outlineMaterial(){
 return new THREE.LineBasicMaterial({color:0x192331});
}

// Project the box onto the screen axes. A long, thin part can use the full width.
export function fittedSpan(box,camera,canvas){
 const size=box.getSize(new THREE.Vector3());
 function extent(axis){
  const v=axis.applyQuaternion(camera.quaternion);
  return size.x*Math.abs(v.x)+size.y*Math.abs(v.y)+size.z*Math.abs(v.z);
 }
 const w=extent(new THREE.Vector3(1,0,0)),h=extent(new THREE.Vector3(0,1,0));
 return 1.24*Math.max(h,w*canvas.clientHeight/Math.max(1,canvas.clientWidth),size.length()*.45,.01);
}
