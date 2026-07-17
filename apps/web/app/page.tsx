import Cards from "./components/ui/cards";
import RadialCarousel from "./components/ui/carousel";

export default function Page() {
  return (
  <div className="">
      <div className=""><Cards /></div>
      <div className="xl:flex justify-evenly">
      <div className="xl:w-1/2"><RadialCarousel itemHeight={200} itemWidth={200} radius={240} theta={35}/></div>
      <div className="xl:w-1/2"><RadialCarousel itemHeight={200} itemWidth={200} radius={240} theta={35}/></div>
      </div>
  </div>
  )
}
