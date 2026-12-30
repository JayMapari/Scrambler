import './cube.css'

const indices = [0, 1, 2, 3]

// Each slice has its own four side strips and a solid interior for quarter turns.
export function Cube() {
  return (
    <div className="constellation" aria-hidden="true">
      <svg viewBox="0 0 600 240" className="orbit">
        <defs>
          <linearGradient id="track">
            <stop stopColor="#2ee7ff" stopOpacity="0" />
            <stop offset=".2" stopColor="#419bff" />
            <stop offset=".5" stopColor="#907aff" stopOpacity=".18" />
            <stop offset=".8" stopColor="#ea57ff" />
            <stop offset="1" stopColor="#ff59cf" stopOpacity="0" />
          </linearGradient>
          <path id="star" d="M0 -9 Q1 -1 7 0 Q1 1 0 9 Q-1 1 -7 0 Q-1 -1 0 -9" />
        </defs>
        <g fill="none" stroke="url(#track)" strokeWidth=".8">
          <ellipse cx="300" cy="124" rx="246" ry="46" transform="rotate(-12 300 124)" opacity=".44" />
          <ellipse cx="300" cy="124" rx="218" ry="44" transform="rotate(13 300 124)" opacity=".28" />
        </g>
        <g className="stardust">
          <use href="#star" x="166" y="78" fill="#66dfff" />
          <use href="#star" x="452" y="147" fill="#e79eff" />
          <use href="#star" transform="translate(415 48) scale(.58)" fill="#b994ff" />
          <use href="#star" transform="translate(196 173) scale(.52)" fill="#9eaaff" />
          <circle cx="127" cy="129" r="2.6" fill="#77b9ff" />
          <circle cx="472" cy="53" r="2" fill="#f59bf9" />
          <circle cx="110" cy="179" r="1.6" fill="#74caff" />
          <circle cx="490" cy="191" r="1.5" fill="#d693ff" />
        </g>
      </svg>
      <div className="levitate">
        <div className="puzzle">
          {indices.map(row => (
            <div className="slice" key={row}>
              {indices.map(face => (
                <div className="strip" key={face}>
                  {indices.map(tile => <i key={tile} />)}
                </div>
              ))}
              <div className="lid">
                {row === 0 && Array.from({length: 16}, (_, tile) => <i key={tile} />)}
              </div>
              <div className="base" />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
