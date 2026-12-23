// A small pixel-art skyline, drawn once at its native resolution.
;(() => {
  const c = document.querySelector('#sky').getContext('2d')
  let seed = 120
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647
  const pick = a => a[Math.floor(rand() * a.length)]
  function box(x, y, w, h, color) {
    c.fillStyle = color
    c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h))
  }
  function glow(x, y, r, color) {
    const grad = c.createRadialGradient(x, y, 0, x, y, r)
    grad.addColorStop(0, color)
    grad.addColorStop(1, 'transparent')
    box(x - r, y - r, 2 * r, 2 * r, grad)
  }
  function disk(x, y, radius, color) {
    for (let dy = -radius; dy <= radius; dy++) {
      const dx = Math.round(Math.sqrt(radius ** 2 - dy ** 2))
      box(x - dx, y + dy, 2 * dx + 1, 1, color)
    }
  }
  const sky = c.createLinearGradient(0, 0, 0, 224)
  ;['#161943','#393b86','#7760b3','#c17abe','#ffb18e'].forEach((col, i) => sky.addColorStop(i / 4, col))
  box(0, 0, 640, 320, sky)
  for (let i = 0; i < 390; i++) {
    const x = rand() * 640, y = rand() * 158
    box(x, y, 1, 1, pick(['#fff9', '#ffe8c8', '#abaedd88', '#fff4']))
    if (i % 23 === 0) {
      glow(x, y, 6, '#ffeeff57')
      box(x, y - 2, 1, 5, '#fffac8')
      box(x - 1, y, 3, 1, '#fffac8')
    }
  }
  for (const [x, y, len] of [[351, 66, 54], [543, 56, 31], [252, 92, 24]]) {
    for (let j = 0; j < len; j++) box(x + j, y - j * .48, 1, 1, `rgba(255,230,221,${1 - j / len})`)
    glow(x, y, 5, '#fffcd9aa')
  }
  glow(471, 85, 104, '#ffd79c77')
  glow(471, 85, 57, '#ffdb9ea8')
  disk(471, 85, 34, '#fff2ce')
  for (const [x, y, r] of [[453,71,7],[446,79,3],[459,96,5],[463,101,3],[480,62,4],[488,65,2],[495,94,5]]) {
    disk(x, y, r, '#ffe4ba88')
  }
  function cloud(x, y, width, height, shade, edge) {
    for (let i = 0; i < width; i += 3) {
      const a = i / width
      const h = Math.round(height * Math.sin(a * Math.PI) *
        (.7 + Math.sin(a * 14) * .17 + Math.cos(a * 27) * .15 + rand() * .1))
      box(x + i, y - h, 3, h + 1, shade)
      box(x + i, y - h, 3, 1, edge)
    }
    for (let i = 0; i < 9; i++) box(x + rand() * width - 18, y + rand() * 5, 6 + rand() * 44, 1, shade)
  }
  for (const [x,y,w,h] of [[508,117,185,43],[308,139,112,19],[184,123,128,26],[393,117,75,7],[530,87,122,16]]) {
    cloud(x,y,w,h,'#8565b2','#c190cd')
  }
  for (const [x,y,w,h] of [[452,151,202,18],[261,162,200,25],[551,138,128,32],[231,147,101,6]]) {
    cloud(x,y,w,h,'#d987b6','#ffb5ad')
  }
  for (let n = 0; n < 2; n++) {
    let ridge = 0
    for (let x = 0; x < 640; x++) {
      ridge = ridge * .96 + rand() * 3 - 1.5
      const y = 174 + n * 17 + Math.sin(x / 28 + n) * 11 + Math.sin(x / 11) * 4 + ridge
      box(x, y, 1, 140, n ? '#685392' : '#9466a2')
    }
  }
  function city(base, spread, colors, size) {
    for (let x = 0; x < 640;) {
      const w = Math.ceil(size * (.4 + rand())), y = Math.floor(base - rand() * spread)
      const col = pick(colors)
      box(x, y, w, 320 - y, col)
      box(x, y, 2, 320 - y, '#aa80cc40')
      if (rand() > .5) box(x + 2, y - 3, w / 2, 3, col)
      if (rand() > .82) {
        box(x + 4, y - 12, 1, 12, col)
        box(x + 4, y - 13, 1, 1, '#ff867a')
      }
      for (let i = 3; i < w - 2; i += 4) {
        for (let j = y + 3; j < base + 14; j += 5) {
          if (rand() > .5) box(x + i, j, 2, 2, pick(['#ffc998','#d3939b','#7265af','#ffe3a2','#9691d9','#554882']))
        }
      }
      x += w
    }
  }
  city(220,34,['#584784','#695292','#604a84'],11)
  // Broadcast tower
  for (let j = 0; j < 66; j++) {
    const w = Math.round((j / 20) ** 2)
    for (const s of [-1,1]) box(387 + s*w,141+j,2,1,j % 12 < 5 ? '#ffb493' : '#763e77')
    if (j % 7 === 0) box(387-w,141+j,w*2+1,1,'#ffb67c')
  }
  box(382,164,12,5,'#723c76')
  box(381,165,14,2,'#ffd392')
  glow(388,141,7,'#ff8b89')
  box(387,140,2,2,'#fff9ba')
  city(242,42,['#393268','#413270','#342956'],16)
  city(272,41,['#211d43','#201f47','#2a2150'],24)
  for (let i=0;i<80;i++) glow(rand()*640,206+rand()*53,3+rand()*6,'#ff966755')
  // Rooftop and two cats facing the moon
  box(0,257,640,63,'#0e0e23')
  box(0,256,640,2,'#6d5085')
  box(0,258,640,6,'#2b2348')
  for(let x=0;x<640;x+=42) box(x,256,2,8,'#141129')
  function cat(x, y, s, dir, shade, rim) {
    const rect = (u,v,w,h,col=shade) => box(x + u*s, y + v*s, w*s, h*s, col)
    for (let j=0;j<57;j++) {
      const dx = dir * (12 + j*.65 + 6*Math.sin(j/8))
      rect(dx, -4 + 0.008*j*j - 2*Math.sin(j/8),6,5)
    }
    for (let j=0;j<55;j++) {
      const w = j<12 ? 13+j*.22 : j<24 ? 16-(j-12)*.48 : 10+9*Math.sin((j-24)/35*2)
      rect(-w,j-54,2*w,2)
      rect(-w,j-54,1,1,rim)
    }
    for (const side of [-1,1]) {
      for(let j=0;j<14;j++) {
        const left = side===1 ? 14-j*.87 : -14-j*.07
        rect(left,j-63,1+j*.94,2)
        rect(left,j-63,1,1,rim)
      }
    }
    rect(-8,-55,16,1,rim)
  }
  cat(507,256,1.05,1,'#111127','#bd779c')
  cat(476,256,.84,-1,'#1b1732','#e599a4')
  // Foreground telegraph lines
  for (const dy of [0,9,21]) {
    for (let i=0;i<124;i++) box(640-i,51+dy+i*.97-i*i*.002,1,1,'#251f49')
  }
  box(582,76,6,181,'#211b40')
  for(const y of [85,104]) {
    box(565,y,40,3,'#211b40')
    for(let i=568;i<605;i+=11) box(i,y-5,3,5,'#211b40')
  }
})()
