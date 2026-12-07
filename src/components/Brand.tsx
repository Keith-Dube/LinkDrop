import { Link2 } from 'lucide-react'

export function Brand({ inverse = false }: { inverse?: boolean }) {
  return (
    <span className={`brand${inverse ? ' brand-inverse' : ''}`}>
      <span className="brand-mark"><Link2 size={21} aria-hidden="true" /></span>
      <span>LinkDrop<span className="brand-period">.</span></span>
    </span>
  )
}
