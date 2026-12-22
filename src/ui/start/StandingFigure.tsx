/** Shows how to stand: whole body in the frame, arms a little away from the sides. */
export function StandingFigure({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 200 320" preserveAspectRatio="xMidYMax meet" aria-hidden>
      <g fill="currentColor">
        <ellipse cx="100" cy="27" rx="17" ry="21" />
        <path d="M91 42h18v16H91z" />
        <path d="M100 53c21 0 33 5 37 17l22 74c2 6-1 11-5 12-5 2-9-1-11-6l-20-55-1 47 7 62-6 96h-18l-5-92-5 92H77l-6-96 7-62-1-47-20 55c-2 5-6 8-11 6-4-1-7-6-5-12l22-74c4-12 16-17 37-17Z" />
        <path d="M76 297h19l1 8c0 5-4 7-9 7H70c-5 0-6-5-3-8ZM124 297h-19l-1 8c0 5 4 7 9 7h17c5 0 6-5 3-8Z" />
      </g>
      <g fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.55">
        <path d="M20 22V6H36M180 22V6H164M20 300v16H36M180 300v16H164" />
      </g>
    </svg>
  )
}
