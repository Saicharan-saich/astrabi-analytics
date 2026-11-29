import React from 'react';

/**
 * Studio illustrations: flat, paper-like drawings for welcome and empty
 * screens. Drawn with the theme's colours, so they suit light and dark.
 * Decorative only (hidden from screen readers).
 */
export type StudioScene = 'charts' | 'data' | 'ask';

export const StudioIllustration: React.FC<{ scene?: StudioScene; className?: string }> = ({ scene = 'charts', className = '' }) => (
    <svg className={`qi-studio-art ${className}`} viewBox="0 0 320 220" role="presentation" aria-hidden="true" focusable="false">
        {/* the wash behind everything */}
        <ellipse cx="166" cy="118" rx="136" ry="92" className="qi-art-wash" />

        {/* back sheet: a bar chart */}
        <g transform="rotate(-7 118 104)">
            <rect x="46" y="44" width="148" height="112" rx="12" className="qi-art-sheet" />
            <rect x="62" y="60" width="54" height="7" rx="3.5" className="qi-art-line" />
            <rect x="66" y="118" width="16" height="24" rx="3" className="qi-art-ink" />
            <rect x="90" y="100" width="16" height="42" rx="3" className="qi-art-ink" />
            <rect x="114" y="110" width="16" height="32" rx="3" className="qi-art-ochre" />
            <rect x="138" y="86" width="16" height="56" rx="3" className="qi-art-clay" />
            <rect x="162" y="94" width="16" height="48" rx="3" className="qi-art-olive" />
        </g>

        {/* front sheet: depends on the scene */}
        <g transform="rotate(4 214 132)">
            <rect x="140" y="70" width="150" height="116" rx="12" className="qi-art-sheet is-front" />
            {scene === 'data' ? (
                <>
                    {[0, 1, 2, 3, 4].map(row => (
                        <g key={row}>
                            <rect x="156" y={90 + row * 17} width="38" height="7" rx="3.5" className={row === 0 ? 'qi-art-clay' : 'qi-art-line'} />
                            <rect x="202" y={90 + row * 17} width="30" height="7" rx="3.5" className="qi-art-line" />
                            <rect x="240" y={90 + row * 17} width="34" height="7" rx="3.5" className={row === 2 ? 'qi-art-ochre' : 'qi-art-line'} />
                        </g>
                    ))}
                </>
            ) : scene === 'ask' ? (
                <>
                    <rect x="156" y="88" width="118" height="22" rx="11" className="qi-art-wash-strong" />
                    <rect x="166" y="96" width="70" height="6" rx="3" className="qi-art-line" />
                    <circle cx="262" cy="99" r="7" className="qi-art-clay" />
                    <path d="M158 168 C 182 150, 196 158, 214 140 S 250 120, 274 118" className="qi-art-stroke-clay" />
                    <circle cx="274" cy="118" r="4.5" className="qi-art-clay" />
                </>
            ) : (
                <>
                    <rect x="156" y="86" width="44" height="7" rx="3.5" className="qi-art-line" />
                    <text x="156" y="122" className="qi-art-figure">+4.2%</text>
                    <path d="M156 170 C 176 160, 186 166, 204 150 S 238 132, 274 120" className="qi-art-stroke-ink" />
                    <path d="M156 172 C 176 166, 190 172, 206 162 S 240 148, 274 146" className="qi-art-stroke-stone" />
                    <circle cx="274" cy="120" r="4.5" className="qi-art-clay" />
                </>
            )}
        </g>

        {/* a spark: the answer */}
        <g className="qi-art-spark">
            <path d="M286 52 l4 10 l10 4 l-10 4 l-4 10 l-4 -10 l-10 -4 l10 -4 z" className="qi-art-clay" />
            <circle cx="262" cy="40" r="3.5" className="qi-art-ochre" />
            <circle cx="40" cy="170" r="5" className="qi-art-olive" />
        </g>
    </svg>
);
