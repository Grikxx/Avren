'use client'

import * as React from 'react'
import { motion } from 'motion/react'
import { Play } from 'lucide-react'
import { Carousel, CarouselNext, CarouselPrevious } from '@/components/ui/carousel'
import { useMusicPlayer, INITIAL_TRACKS } from '@/lib/music-context'

const MusicGenres = [
  {
    image: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600&auto=format&fit=crop&q=80',
    title: 'Midnight Chroma',
    category: 'Synthwave',
    trackId: 1
  },
  {
    image: 'https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80',
    title: 'Resonance Void',
    category: 'Dark Ambient',
    trackId: 2
  },
  {
    image: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80',
    title: 'Solitude in Berlin',
    category: 'Melodic Techno',
    trackId: 3
  },
  {
    image: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=600&auto=format&fit=crop&q=80',
    title: 'Afterglow Protocol',
    category: 'Future Garage',
    trackId: 4
  },
  {
    image: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80',
    title: 'Velvet Horizon',
    category: 'Lo-Fi Chill',
    trackId: 5
  },
  {
    image: 'https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=600&auto=format&fit=crop&q=80',
    title: 'Quantum Drift',
    category: 'Cyberpunk Beats',
    trackId: 6
  }
]

const SPRING = { type: 'spring' as const, stiffness: 280, damping: 26, mass: 0.85 }

function arcStyle(offset: number, radius: number, theta: number) {
  const rad = (offset * theta * Math.PI) / 180
  const abs = Math.abs(offset)

  return {
    x: radius * Math.sin(rad),
    rotateY: -offset * theta,
    scale: Math.max(0.48, 1 - abs * 0.16),
    opacity: abs > 2 ? 0 : Math.max(0.12, 1 - abs * 0.38),
    zIndex: 10 - abs
  }
}

interface RadialCarouselProps {
  itemWidth?: number
  itemHeight?: number
  radius?: number
  theta?: number
}

const RadialCarousel = ({
  itemWidth = 140,
  itemHeight = 210,
  radius = 160,
  theta = 35
}: RadialCarouselProps) => {
  const total = MusicGenres.length
  const [active, setActive] = React.useState(0)
  const { playTrack } = useMusicPlayer()

  const go = React.useCallback((dir: 1 | -1) => setActive(i => (i + dir + total) % total), [total])

  React.useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') go(-1)
      else if (e.key === 'ArrowRight') go(1)
    }

    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [go])

  const handleSlideClick = (index: number, trackId: number) => {
    if (active === index) {
      const found = INITIAL_TRACKS.find(t => t.id === trackId)
      if (found) playTrack(found)
    } else {
      setActive(index)
    }
  }

  return (
    <Carousel className='flex w-full flex-col items-center gap-6 py-4 select-none'>
      <div className='relative w-full' style={{ height: itemHeight }}>
        {MusicGenres.map((slide, i) => {
          const raw = (i - active + total) % total
          const offset = raw > total / 2 ? raw - total : raw
          const { x, rotateY, scale, opacity, zIndex } = arcStyle(offset, radius, theta)

          return (
            <motion.div
              key={i}
              className='absolute top-0 left-1/2 cursor-pointer'
              style={{ width: itemWidth, height: itemHeight, marginLeft: -itemWidth / 2, zIndex }}
              animate={{ x, rotateY, scale, opacity }}
              transition={SPRING}
              onClick={() => handleSlideClick(i, slide.trackId)}
              aria-label={`Play ${slide.title}`}
            >
              <div className='relative size-full overflow-hidden rounded-2xl shadow-xl border border-primary/20 bg-card'>
                <img src={slide.image} alt={slide.title} className='size-full object-cover' draggable={false} />

                <div className='from-black/90 via-black/30 absolute inset-0 bg-gradient-to-t to-transparent' />

                {offset === 0 && (
                  <div className="absolute top-2 right-2 size-7 rounded-full bg-primary/90 text-primary-foreground flex items-center justify-center shadow-md">
                    <Play className="size-3.5 fill-current ml-0.5" />
                  </div>
                )}

                <motion.div
                  className='absolute inset-x-0 bottom-0 px-3 pb-3'
                  animate={{ opacity: offset === 0 ? 1 : 0, y: offset === 0 ? 0 : 12 }}
                  transition={{ duration: 0.25 }}
                >
                  <span className='text-primary text-[9px] font-bold tracking-[0.16em] uppercase'>
                    {slide.category}
                  </span>
                  <p className='text-foreground mt-0.5 text-xs leading-snug font-semibold truncate'>
                    {slide.title}
                  </p>
                </motion.div>
              </div>
            </motion.div>
          )
        })}
      </div>

      <div className='flex items-center gap-3'>
        <CarouselPrevious className='static top-auto left-auto translate-y-0 h-8 w-8' onClick={() => go(-1)} disabled={false} />
        <CarouselNext className='static top-auto right-auto translate-y-0 h-8 w-8' onClick={() => go(1)} disabled={false} />
      </div>
    </Carousel>
  )
}

export default RadialCarousel