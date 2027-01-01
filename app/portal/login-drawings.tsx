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
      <text x="318" y="48">101</text><text x="47" y="138">102</text><text x="370" y="239">103</text>
      <text x="40" y="380">FIG. 01</text>
    </g>
  </svg>;
}
