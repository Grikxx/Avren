"use client";

import ExpandableCards, {
  type Card,
} from "@/components/smoothui/expandable-cards";
import { useState } from "react";

const Cards = () => {
  const [selected, setSelected] = useState<number | null>(null);

  const demoCards: Card[] = [
    {
      id: 1,
      title: "Summer Opening",
      image:
        "https://images.unsplash.com/photo-1507525428034-b723cf961d3e?w=600&auto=format&fit=crop&q=80",
      content:
        "Join us for the Summer Opening event, where we celebrate the start of a vibrant season filled with art and culture.",
      author: {
        name: "Eduardo Calvo",
        role: "CEO & Founder",
        image:
          "https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=96&h=96&fit=crop",
      },
    },
    {
      id: 2,
      title: "Fashion",
      image:
        "https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=600&auto=format&fit=crop&q=80",
      content:
        "Explore the latest trends in fashion at our exclusive showcase, featuring renowned designers and unique styles.",
      author: {
        name: "Sarah Chen",
        role: "Head of Design",
        image:
          "https://images.unsplash.com/photo-1517841905240-472988babdf9?w=96&h=96&fit=crop",
      },
    },
    {
      id: 3,
      title: "Gallery Art",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Immerse yourself in the world of art at our gallery, showcasing stunning pieces from emerging and established artists.",
      author: {
        name: "Marcus Johnson",
        role: "Lead Developer",
        image:
          "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      },
    },
    {
      id: 4,
      title: "Dreams",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Join us on a journey through dreams, exploring the subconscious and the art of dreaming.",
      author: {
        name: "Emily Rodriguez",
        role: "Product Manager",
        image:
          "https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=96&h=96&fit=crop",
      },
    },
    {
      id: 5,
      title: "Gallery Art",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Immerse yourself in the world of art at our gallery, showcasing stunning pieces from emerging and established artists.",
      author: {
        name: "Marcus Johnson",
        role: "Lead Developer",
        image:
          "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      },
    },
    {
      id: 6,
      title: "Gallery Art",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Immerse yourself in the world of art at our gallery, showcasing stunning pieces from emerging and established artists.",
      author: {
        name: "Marcus Johnson",
        role: "Lead Developer",
        image:
          "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      },
    },
    {
      id: 7,
      title: "Gallery Art",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Immerse yourself in the world of art at our gallery, showcasing stunning pieces from emerging and established artists.",
      author: {
        name: "Marcus Johnson",
        role: "Lead Developer",
        image:
          "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      },
    },
    {
      id: 8,
      title: "Gallery Art",
      image:
        "https://images.unsplash.com/photo-1460661419201-fd4cecdf8a8b?w=600&auto=format&fit=crop&q=80",
      content:
        "Immerse yourself in the world of art at our gallery, showcasing stunning pieces from emerging and established artists.",
      author: {
        name: "Marcus Johnson",
        role: "Lead Developer",
        image:
          "https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=96&h=96&fit=crop",
      },
    },
  ];

  return (
    <ExpandableCards
      cards={demoCards}
      onSelect={setSelected}
      selectedCard={selected}
      onPlayClick={() => alert("Hi")}
    />
  );
};

export default Cards;
