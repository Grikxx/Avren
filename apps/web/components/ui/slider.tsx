"use client"

import * as React from "react"
import { cn } from "@/lib/utils"

export interface SliderProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> {
  value: number
  min?: number
  max?: number
  step?: number
  onChange: (value: number) => void
  trackColor?: string
  accentColor?: string
}

export function Slider({
  value,
  min = 0,
  max = 100,
  step = 1,
  onChange,
  className,
  disabled = false,
  ...props
}: SliderProps) {
  const percentage = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))

  return (
    <div
      className={cn(
        "relative flex w-full touch-none select-none items-center group cursor-pointer py-1.5",
        disabled && "opacity-50 cursor-not-allowed",
        className
      )}
    >
      {/* Background Track */}
      <div className="relative h-1.5 w-full grow overflow-hidden rounded-full bg-secondary dark:bg-white/15 transition-all group-hover:h-2">
        {/* Filled Progress */}
        <div
          className="absolute h-full rounded-full bg-primary transition-[width] duration-75"
          style={{ width: `${percentage}%` }}
        />
      </div>

      {/* Interactive Thumb */}
      <div
        className="pointer-events-none absolute size-3.5 rounded-full border-2 border-primary bg-background shadow-md transition-transform duration-100 group-hover:scale-125 group-active:scale-110 -translate-x-1/2"
        style={{ left: `${percentage}%` }}
      />

      {/* Hidden Native Range for Accessibility and Dragging */}
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="absolute inset-0 size-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
        {...props}
      />
    </div>
  )
}
