"use client";

import { Play } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

// ease-out-quint for entering/exiting elements
const EASE_OUT_QUINT = [0.23, 1, 0.32, 1] as const;

export interface Card {
  author?: {
    name: string;
    role: string;
    image: string;
  };
  content: string;
  id: number;
  image: string;
  title: string;
}

export interface ExpandableCardsProps {
  cardClassName?: string;
  cards: Card[];
  className?: string;
  onSelect?: (id: number | null) => void;
  selectedCard?: number | null;
  cardWidth?: number;
  expandedWidth?: number;
  cardHeight?: number;
  playButtonSize?: number;
  onPlayClick?: (id: number) => void;
  // Added author image size prop
  authorImageSize?: number;
}

export default function ExpandableCards({
  cards,
  selectedCard: controlledSelected,
  onSelect,
  className = "",
  cardClassName = "",
  cardWidth = 200,
  expandedWidth = 400,
  cardHeight = 200,
  playButtonSize = 48, 
  onPlayClick,
  authorImageSize = 28, // Defaulting to your original 48px
}: ExpandableCardsProps) {
  const [internalSelected, setInternalSelected] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const selectedCard =
    controlledSelected === undefined ? internalSelected : controlledSelected;

  const expandedContentWidth = expandedWidth - cardWidth;

  useEffect(() => {
    if (scrollRef.current) {
      const scrollWidth = scrollRef.current.scrollWidth;
      const clientWidth = scrollRef.current.clientWidth;
      scrollRef.current.scrollLeft = (scrollWidth - clientWidth) / 2;
    }
  }, []);

  const handleCardClick = (id: number) => {
    if (selectedCard === id) {
      if (onSelect) {
        onSelect(null);
      } else {
        setInternalSelected(null);
      }
    } else {
      if (onSelect) {
        onSelect(id);
      } else {
        setInternalSelected(id);
      }
      const cardElement = document.querySelector(`[data-card-id="${id}"]`);
      if (cardElement) {
        cardElement.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
          inline: "center",
        });
      }
    }
  };

  return (
    <div className={`flex w-full flex-col gap-4 overflow-scroll p-4 ${className}`}>
      <div
        className="scrollbar-hide mx-auto flex overflow-x-auto pt-4 pb-8"
        ref={scrollRef}
        style={{
          scrollSnapType: "x mandatory",
          scrollPaddingLeft: "20%",
        }}
      >
        {cards.map((card) => (
          <motion.div
            animate={{
              width: selectedCard === card.id ? expandedWidth : cardWidth,
            }}
            aria-label={`${card.title} card${selectedCard === card.id ? ", expanded" : ""}`}
            aria-selected={selectedCard === card.id}
            className={`relative mr-4 shrink-0 cursor-pointer overflow-hidden rounded-2xl border bg-background shadow-lg focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 ${cardClassName}`}
            data-card-id={card.id}
            key={card.id}
            layout
            onClick={() => handleCardClick(card.id)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                handleCardClick(card.id);
              }
            }}
            role="button"
            style={{
              scrollSnapAlign: "start",
              height: cardHeight,
            }}
            tabIndex={0}
            transition={
              shouldReduceMotion
                ? { duration: 0 }
                : {
                    duration: 0.25,
                    ease: EASE_OUT_QUINT,
                  }
            }
          >
            <div className="relative h-full" style={{ width: cardWidth }}>
              <img
                alt={card.title}
                className="h-full w-full object-cover"
                height={cardHeight}
                src={card.image || "/placeholder.svg"}
                width={cardWidth}
              />
              <div className="absolute inset-0 bg-black/20" />
              <div className="absolute inset-0 flex flex-col justify-between p-6 text-accent">
                <h2 className="font-bold text-2xl">{card.title}</h2>
                <div className="flex items-center gap-2">
                  <button
                    aria-label={`Play video: ${card.title}`}
                    className="ease flex items-center justify-center rounded-full bg-background/30 backdrop-blur-sm transition-transform duration-200 hover:scale-110 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                    style={{
                      height: playButtonSize,
                      width: playButtonSize,
                      minHeight: playButtonSize,
                      minWidth: playButtonSize,
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (onPlayClick) onPlayClick(card.id);
                    }}
                    type="button"
                  >
                    <Play className="h-6 w-6 text-accent-foreground" />
                  </button>
                  <span className="font-medium text-sm">Play video</span>
                </div>
              </div>
            </div>
            <AnimatePresence mode="popLayout">
              {selectedCard === card.id && (
                <motion.div
                  animate={
                    shouldReduceMotion
                      ? { width: expandedContentWidth, opacity: 1 }
                      : { width: expandedContentWidth, opacity: 1, filter: "blur(0px)" }
                  }
                  className="absolute top-0 right-0 h-full bg-background"
                  exit={
                    shouldReduceMotion
                      ? { width: 0, opacity: 0 }
                      : { width: 0, opacity: 0, filter: "blur(5px)" }
                  }
                  initial={
                    shouldReduceMotion
                      ? { width: 0, opacity: 0 }
                      : { width: 0, opacity: 0, filter: "blur(5px)" }
                  }
                  transition={
                    shouldReduceMotion
                      ? { duration: 0 }
                      : {
                          duration: 0.25,
                          ease: EASE_OUT_QUINT,
                          opacity: { duration: 0.2, delay: 0.1 },
                        }
                  }
                >
                  <motion.div
                    animate={
                      shouldReduceMotion
                        ? { opacity: 1, x: 0 }
                        : { opacity: 1, x: 0, filter: "blur(0px)" }
                    }
                    style={{ width: expandedContentWidth }}
                    className="flex h-full flex-col p-8"
                    exit={
                      shouldReduceMotion
                        ? { opacity: 0, x: 20 }
                        : { opacity: 0, x: 20, filter: "blur(5px)" }
                    }
                    initial={
                      shouldReduceMotion
                        ? { opacity: 0, x: 20 }
                        : { opacity: 0, x: 20, filter: "blur(5px)" }
                    }
                    transition={
                      shouldReduceMotion
                        ? { duration: 0 }
                        : { delay: 0.2, duration: 0.2, ease: EASE_OUT_QUINT }
                    }
                  >
                    <div className="overflow-y-auto pb-4">
                      <p className="text-primary-foreground text-sm">
                        {card.content}
                      </p>
                    </div>
                    
                    {card.author && (
                      <div className="mt-auto flex items-center gap-3">
                        {/* Replaced hardcoded h-12 w-12 with inline styles binding to authorImageSize */}
                        <div 
                          className="shrink-0 overflow-hidden rounded-full border bg-primary"
                          style={{
                            height: authorImageSize,
                            width: authorImageSize,
                            minHeight: authorImageSize,
                            minWidth: authorImageSize,
                          }}
                        >
                          <img
                            alt={card.author.name}
                            className="h-full w-full object-cover"
                            height={authorImageSize}
                            src={card.author.image}
                            width={authorImageSize}
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground truncate">
                            {card.author.name}
                          </p>
                          <p className="text-primary-foreground text-xs truncate">
                            {card.author.role}
                          </p>
                        </div>
                      </div>
                    )}
                  </motion.div>
                </motion.div>
              )}
            </AnimatePresence>
          </motion.div>
        ))}
      </div>
    </div>
  );
}