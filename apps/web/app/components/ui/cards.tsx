"use client";

import React, { useState } from "react";
import ExpandableCards, {
  type Card,
} from "@/components/smoothui/expandable-cards";
import { useMusicPlayer, INITIAL_TRACKS } from "@/lib/music-context";

const musicCardsData: Card[] = [
  {
    id: 1,
    title: "Midnight Chroma",
    image:
      "https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=600&auto=format&fit=crop&q=80",
    content:
      "A nocturnal odyssey of analog synthesizers and gated reverbs. Mastered for Avren Spatial Audio engine. Featured in Tokyo Cyber Session.",
    author: {
      name: "Neon Mirage",
      role: "Electronic Producer",
      image:
        "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=96&h=96&fit=crop",
    },
  },
  {
    id: 2,
    title: "Resonance Void",
    image:
      "https://images.unsplash.com/photo-1518709268805-4e9042af9f23?w=600&auto=format&fit=crop&q=80",
    content:
      "Submerged sub-bass textures and organic tape delays designed for deep work, coding, and creative flow states.",
    author: {
      name: "Aetheria",
      role: "Ambient Composer",
      image:
        "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
    },
  },
  {
    id: 3,
    title: "Solitude in Berlin",
    image:
      "https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=600&auto=format&fit=crop&q=80",
    content:
      "128 BPM hypnotic industrial groove recorded live in Kreuzberg. Featuring driving 909 kicks and raw modular synth sequences.",
    author: {
      name: "Klangwerk",
      role: "Techno Artist",
      image:
        "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=96&h=96&fit=crop",
    },
  },
  {
    id: 4,
    title: "Afterglow Protocol",
    image:
      "https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=600&auto=format&fit=crop&q=80",
    content:
      "Syncopated garage percussion with mournful pitch-shifted vocal chops. Best experienced with studio reference monitors.",
    author: {
      name: "Subterranean",
      role: "Future Garage",
      image:
        "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=96&h=96&fit=crop",
    },
  },
  {
    id: 5,
    title: "Velvet Horizon",
    image:
      "https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=600&auto=format&fit=crop&q=80",
    content:
      "Warm vinyl crackle, Fender Rhodes chords, and mellow drum loops. Relax and let your mind drift into cosmic tranquility.",
    author: {
      name: "Luna Sol",
      role: "Lo-Fi Artist",
      image:
        "https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=96&h=96&fit=crop",
    },
  },
  {
    id: 6,
    title: "Quantum Drift",
    image:
      "https://images.unsplash.com/photo-1492684223066-81342ee5ff30?w=600&auto=format&fit=crop&q=80",
    content:
      "High-energy cyberpunk soundtrack with neuro-bass modulations and aggressive arpeggiators. Pure adrenaline for your sessions.",
    author: {
      name: "Hyperion FX",
      role: "Sound Architect",
      image:
        "https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=96&h=96&fit=crop",
    },
  },
];

const Cards = () => {
  const [selected, setSelected] = useState<number | null>(null);
  const { playTrack } = useMusicPlayer();

  const handlePlayCard = (id: number) => {
    const foundTrack = INITIAL_TRACKS.find((t) => t.id === id);
    if (foundTrack) {
      playTrack(foundTrack);
    }
  };

  return (
    <div className="w-full">
      <ExpandableCards
        cards={musicCardsData}
        onSelect={setSelected}
        selectedCard={selected}
        onPlayClick={handlePlayCard}
      />
    </div>
  );
};

export default Cards;
