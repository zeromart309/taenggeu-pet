import * as THREE from 'three';

// Floor coordinates in egg heights. The vignette shares only the shell shadow's
// ground origin, never the rocking pivot or the body used for framing and taps.
export function gingerbread(shadowMap: THREE.Texture) {
  const floor = new THREE.Group();
  const house = new THREE.Group();
  house.position.set(-.76, 0, .09);
  house.rotation.y = .36;
  floor.add(house);
  const biscuit = new THREE.MeshStandardMaterial({ color: 0xb75a26, roughness: .94 });
  const crust = new THREE.MeshStandardMaterial({ color: 0x743213 });
  const sugar = new THREE.MeshStandardMaterial({ color: 0xf1efed, roughness: .46 });
  const cherry = new THREE.MeshStandardMaterial({ color: 0xb50823, roughness: .24 });
  const glass = new THREE.MeshBasicMaterial({ color: 0xffed96 });
  const glow = new THREE.MeshBasicMaterial({
    map: shadowMap, color: 0xffb348, transparent: true, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const contact = new THREE.MeshBasicMaterial({ map: shadowMap, transparent: true, depthWrite: false });
  function add(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material,
    x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }
  function block(material: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number) {
    return add(house, new THREE.BoxGeometry(w,h,d), material, x,y,z);
  }
  const sphere = new THREE.SphereGeometry(1,16,10);
  const dollops: THREE.Matrix4[] = [];
  function icing(parent: THREE.Group, x: number, y: number, z: number, w: number, h: number, d: number) {
    parent.updateMatrix();
    const local = new THREE.Matrix4().makeScale(w,h,d).setPosition(x,y,z);
    dollops.push(local.premultiply(parent.matrix));
  }
  for (const [x, z, r] of [[-.76,.09,.32],[.60,.13,.18]]) {
    add(floor, new THREE.PlaneGeometry(r*2.35,r*1.95), contact, x,0,z).rotation.x = -Math.PI/2;
    icing(floor,x,.019,z,r*.88,.035,r*.68);
    for (let i=0; i<15; i++) {
      const a = i*2*Math.PI/15;
      icing(floor,x+r*.72*Math.sin(a),.021,z+r*.52*Math.cos(a),r*.22,.026+.01*Math.sin(5*a),r*.21);
    }
  }

  const gable = new THREE.Shape();
  gable.moveTo(-.17,0);
  gable.lineTo(.17,0);
  gable.lineTo(.17,.24);
  gable.lineTo(0,.405);
  gable.lineTo(-.17,.24);
  gable.closePath();
  add(house, new THREE.ExtrudeGeometry(gable, { depth:.26, bevelSegments:3, bevelSize:.009, bevelThickness:.009 }),
    biscuit,0,.025,-.13);
  block(crust,0,.115,.15,.089,.15,.024);
  add(house,sphere,crust,0,.188,.15).scale.set(.045,.043,.014);
  add(house,sphere,glass,.024,.129,.167).scale.setScalar(.009);
  add(house,sphere,sugar,0,.304,.145).scale.set(.05,.05,.012);
  add(house,sphere,cherry,0,.304,.154).scale.set(.036,.036,.012);
  for (const side of [-1,1]) {
    const x = side*.108;
    block(crust,x,.158,.144,.091,.113,.015);
    block(glass,x,.158,.154,.076,.096,.009);
    block(crust,x,.158,.161,.009,.1,.009);
    block(crust,x,.16,.161,.077,.009,.009);
    add(house,new THREE.PlaneGeometry(.21,.21),glow,x,.158,.168);
    icing(house,x,.103,.158,.054,.014,.021);
    block(glass,side*.18,.155,0,.007,.096,.096);
    block(crust,side*.185,.155,0,.009,.105,.011);
    block(crust,side*.185,.155,0,.009,.011,.105);
    block(crust,side*.102,.333,0,.314,.042,.364).rotation.z = -side*.77;
    // Piped ridges leave hairlines of baked gingerbread between rows.
    for (let row=0; row<6; row++) {
      const d = row*.041;
      const ridge = add(house,sphere,sugar,side*d,.468-d*.97,0);
      ridge.scale.set(.033,.025,.206);
      ridge.rotation.z = -side*.77;
    }
    for (let i=0; i<=8; i++) {
      const u=i/8;
      icing(house,side*.218,.249,.18-.36*u,.032,.04+.022*Math.cos(i*2.5),.035);
      icing(house,side*.21*u,.46-.206*u,.188,.029,.039,.025);
      if (i%3===1) add(house,sphere,cherry,side*.21*u,.497-.206*u,.19).scale.setScalar(.019);
    }
  }
  const piped = new THREE.InstancedMesh(sphere,sugar,dollops.length);
  dollops.forEach((m,i)=>piped.setMatrixAt(i,m));
  floor.add(piped);

  // Sweep a round peppermint stick along a straight stem and semicircular hook.
  const path = new THREE.CurvePath<THREE.Vector3>();
  path.add(new THREE.LineCurve3(new THREE.Vector3(),new THREE.Vector3(0,.245,0)));
  const hook = Array.from({length:17},(_,i)=>{
    const a = Math.PI*i/16;
    return new THREE.Vector3(.069*(1-Math.cos(a)),.245+.069*Math.sin(a),0);
  });
  path.add(new THREE.CatmullRomCurve3(hook));
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fffaf0';
  ctx.fillRect(0,0,128,128);
  ctx.fillStyle = '#c30a29';
  ctx.transform(1,0,1,1,0,0);
  for (let i=-1;i<=0;i++) ctx.fillRect(128*i,0,58,128);
  const stripe = new THREE.CanvasTexture(canvas);
  stripe.colorSpace = THREE.SRGBColorSpace;
  stripe.wrapS = THREE.RepeatWrapping;
  stripe.repeat.x = 7;
  const candy = new THREE.MeshStandardMaterial({map:stripe, roughness:.23});
  const cane = new THREE.Group();
  cane.position.set(.54,.044,.13);
  cane.rotation.z = -.19;
  floor.add(cane);
  add(cane,new THREE.TubeGeometry(path,64,.026,20),candy,0,0,0);
  add(cane,sphere,sugar,.138,.245,0).scale.setScalar(.026);
  return { floor, stripe, materials:[biscuit,crust,sugar,cherry,glass,candy,glow,contact], contact, glow };
}
