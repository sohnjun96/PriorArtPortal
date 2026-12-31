// Patent-style section drawings. The ellipses and chip layers share a common axis
// within each figure so the moving parts stay aligned with their construction lines.
function LensRing({ y, height }: { y: number; height: number }) {
  return <g transform={`translate(0 ${y})`}>
    <path d={`M-91 0v${height}a91 35 0 0 0 182 0V0`} fill="url(#pp-metal)" />
    {Array.from({ length: 47 }, (_, i) => {
      const angle = Math.PI * (i + 1) / 48;
      return <path key={i} d={`M${91 * Math.cos(angle)} ${35 * Math.sin(angle) + 3}v${height - 6}`} opacity=".58" />;
    })}
    <ellipse rx="91" ry="35" fill="url(#pp-metal)" />
    <ellipse rx="85" ry="32" opacity=".55" />
    <ellipse rx="74" ry="28" fill="#0c2853" />
    <path d="M-73 4a74 28 0 0 1 146 0M-73 8a74 28 0 0 1 146 0" opacity=".65" />
    <path d={`M-86 ${height + 12}v4a86 33 0 0 0 172 0v-4`} />
  </g>;
}

export function LensDrawing() {
  return <svg viewBox="0 0 420 420" className="pp-patent pp-optics">
    <defs>
      <linearGradient id="pp-metal">
        <stop stopColor="#1a5182" /><stop offset=".24" stopColor="#387caa" />
        <stop offset=".44" stopColor="#104378" /><stop offset=".84" stopColor="#0c204a" />
        <stop offset="1" stopColor="#1d6091" />
      </linearGradient>
      <radialGradient id="pp-glass" cx=".55" cy=".36" r=".67">
        <stop stopColor="#07489a" stopOpacity=".2" /><stop offset=".72" stopColor="#48cfff" stopOpacity=".4" />
        <stop offset="1" stopColor="#99faff" stopOpacity=".95" />
      </radialGradient>
    </defs>
    <g transform="translate(211 208) rotate(26)">
      <g opacity=".4">
        <path d="M0-234V228M-142-132H141M-134 119H133" strokeDasharray="18 4 2 4" />
        <path d="M-91-132V140M91-132V140M-74-132V119M74-132V119" strokeDasharray="4 6" />
        <ellipse rx="115" ry="44" cy="-132" />
        <ellipse rx="115" ry="44" cy="119" />
      </g>
      <LensRing y={-132} height={26} />
      <path d="M-67-126A67 24 0 0 1 67-126M-54-116A58 22 0 0 1 54-116" opacity=".6" />
      <path d="M-62-94 0 119 62-94M-37-94 0 119 37-94" opacity=".48" />
      <g className="pp-lens-glass">
        <path d="M-79-32a79 31 0 1 1 158 0v6a79 31 0 0 1-158 0Z" fill="url(#pp-glass)" />
        <ellipse rx="79" ry="31" cy="-32" stroke="#e4fcff" />
        <path d="M-68-34Q-50-60 8-56M21-8Q49-10 62-22" strokeWidth="2.5" stroke="#b1faff" />
        <ellipse rx="63" ry="24" cy="-32" opacity=".4" />
      </g>
      <g transform="translate(0 43) scale(1 .385)" strokeWidth="1.5">
        <circle r="84" fill="#153b6a" /><circle r="79" /><circle r="71" />
        <circle r="28" fill="#0989cc" fillOpacity=".5" />
        {Array.from({ length: 10 }, (_, i) => <g key={i} transform={`rotate(${36 * i})`}>
          <path d="M28 0Q32-32 4-71" /><circle cx="74.5" r="1.6" />
        </g>)}
      </g>
      <path d="M-84 43v5a84 32 0 0 0 168 0v-5" />
      <LensRing y={119} height={31} />
      <g opacity=".7">
        <ellipse cy="123" rx="65" ry="23" />
        <ellipse cy="126" rx="56" ry="18" />
        <ellipse cy="128" rx="50" ry="15" />
      </g>
    </g>
    <g className="pp-callouts">
      <path d="M193 62 154 34H98M274 202l61-26h59M97 290l-26-28H30" />
      <circle cx="193" cy="62" r="2" /><circle cx="274" cy="202" r="2" /><circle cx="97" cy="290" r="2" />
      <text x="99" y="28">101</text><text x="364" y="170">102</text><text x="31" y="256">103</text>
      <text x="299" y="364">FIG. 01</text>
    </g>
  </svg>;
}

function ChipLayer({ size, height, y }: { size: number; height: number; y: number }) {
  const half = size / 2;
  return <g transform={`translate(0 ${y})`}>
    <path d={`M${-size} 0 0 ${-half} ${size} 0v${height}L0 ${half + height} ${-size} ${height}Z`} fill="url(#pp-silicon)" />
    <path d={`M${-size} 0 0 ${half} ${size} 0M0 ${half}v${height}`} />
    <path d={`M${-size + 10} 0 0 ${-half + 5} ${size - 10} 0 0 ${half - 5}Z`} opacity=".55" />
  </g>;
}

export function ProcessorDrawing() {
  return <svg viewBox="0 0 420 420" className="pp-patent pp-silicon">
    <defs>
      <linearGradient id="pp-silicon" x1="0" y1="0" x2="1" y2=".5">
        <stop stopColor="#0c3776" /><stop offset=".48" stopColor="#285caa" />
        <stop offset=".52" stopColor="#12448b" /><stop offset="1" stopColor="#0f255b" />
      </linearGradient>
      <g id="pp-pin-bank">
        {Array.from({ length: 16 }, (_, i) => <path key={i}
          d={`M${i * 8.5 + 6} ${i * 4.25 + 3}v12l-12 6v5l-7 3.5m15-29v12l-12 6v5l-7 3.5`} />)}
      </g>
      <g id="pp-die">
        <rect x="5" y="5" width="24" height="35" /><rect x="33" y="5" width="13" height="35" />
        <rect x="50" y="5" width="13" height="35" />
        <path d="M7 50h55m-55 5h55m-55 5h55M8 9h18v13H8ZM8 26h18m-18 4h18m-18 4h18" />
        <path d="M38 9v27m4-27v27m13-27v27m4-27v27" opacity=".65" />
      </g>
    </defs>
    <g transform="translate(210 210)">
      <path d="M-250-3 0-128 250-3M-246-40 0 83 246-40M0-213V203M-145-52V108M145-52V108" strokeDasharray="14 5 2 5" opacity=".4" />
      <path d="M-91-107V54M91-107V54M0-154V102M-122-17V84M122-17V84" strokeDasharray="4 5" opacity=".65" />
      <g opacity=".72">
        <use href="#pp-pin-bank" x="-144" y="90" />
        <use href="#pp-pin-bank" x="-144" y="90" transform="scale(-1 1)" />
      </g>
      <ChipLayer size={144} height={15} y={77} />
      <g transform="translate(0 77) scale(1 .5)">
        {[0, 90, 180, 270].map(angle => <g key={angle} transform={`rotate(${angle})`} opacity=".7">
          {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${3 + i * 12} ${126 - i * 12}l6-6 1-9 18-18`} />)}
        </g>)}
      </g>
      <ChipLayer size={122} height={9} y={-6} />
      <path d="M-92-6 0-52 92-6 0 40Z" fill="#226fc6" />
      <g className="pp-chip-core">
        <ChipLayer size={91} height={13} y={-98} />
        <g transform="translate(0 -98) scale(.57 .285) rotate(45)" strokeWidth="1.8" stroke="#bcecff">
          {[0, 90, 180, 270].map(angle => <use key={angle} href="#pp-die" transform={`rotate(${angle})`} />)}
        </g>
      </g>
    </g>
    <g className="pp-callouts">
      <path d="M246 94l44-40h58M142 174l-46-30H46M328 274l32-29h39" />
      <circle cx="246" cy="94" r="2" /><circle cx="142" cy="174" r="2" /><circle cx="328" cy="274" r="2" />
      <text x="318" y="48">201</text><text x="47" y="138">202</text><text x="370" y="239">203</text>
      <text x="40" y="380">FIG. 02</text>
    </g>
  </svg>;
}
