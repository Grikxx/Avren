import { useState,useMemo,useRef,useLayoutEffect,type ReactNode } from "react";
import { type Track } from "@/lib/catalog";
import { filterTracks, sorts } from "@/lib/media-library";

export function useFilter(items: Track[]) {
  const [text, find] = useState("");
  const [sort, change] = useState<string>(sorts[0]);
  const filtered = useMemo(()=>filterTracks(items, text, sort),[items,text,sort]);
  const tools = (
    <div className="compact list-tools">
      <input
        type="search"
        value={text}
        aria-label="Filter songs"
        placeholder="Filter songs"
        onChange={(e) => find(e.target.value)}
      />
      <select
        aria-label="Sort songs"
        value={sort}
        onChange={(e) => change(e.target.value)}
      >
        {sorts.map((name) => (
          <option key={name} value={name}>
            {name === "Original order" ? "Original" : name}
          </option>
        ))}
      </select>
    </div>
  );
  return { filtered, tools, custom: !!text || sort !== sorts[0] };
}
// Only mount rows around the viewport. Positions and callbacks always use
// indices into the full sorted list, even when scrolled to the last song.
export function ContinuousList<T extends {id: string}>({
  items, height, children, className = ""
}: {items:T[]; height:number; children:(item:T,index:number)=>ReactNode; className?:string}) {
  const ref = useRef<HTMLDivElement>(null);
  const [range, setRange] = useState<[number,number]>([0,32]);
  const [focused,setFocused]=useState<string>();
  const count=items.length;
  const windowed = count > 80;
  useLayoutEffect(()=>{
    const el=ref.current;
    const scroller=el?.closest("[data-list-scroll], .panel, main");
    if (!windowed || !el || !scroller) return;
    // Keep at least six spare rows on either side during an Android fling.
    // Resizes and jumps still measure immediately, regardless of direction.
    const stride = scroller.closest(".android") ? height * 6 : 0;
    let measuredAt = 0;
    function measure() {
      measuredAt = scroller!.scrollTop;
      const top = scroller!.getBoundingClientRect().top - el!.getBoundingClientRect().top;
      const from=Math.max(0,Math.floor(top/height)-12);
      const end=Math.min(count,Math.ceil((top+scroller!.clientHeight)/height)+12);
      setRange(old=>old[0]===from && old[1]===end ? old : [from,end]);
    }
    function onScroll() {
      if (!stride || Math.abs(scroller!.scrollTop - measuredAt) >= stride) measure();
    }
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(scroller);
    observer.observe(el.parentElement!);
    scroller.addEventListener("scroll",onScroll,{passive:true});
    return ()=>{
      observer.disconnect();
      scroller.removeEventListener("scroll",onScroll);
    };
  },[windowed,count,height]);
  if(!windowed) return <div ref={ref} className={className}>{items.map(children)}</div>;
  const [start,end]=range;
  const indices=Array.from({length:Math.max(0,Math.min(end,count)-start)},(_,i)=>start+i);
  // Keep a drag handle or a focused button alive when scrolling with the keyboard.
  if(focused){
    const i=items.findIndex(item=>item.id===focused);
    if(i>=0 && i<start) indices.unshift(i);
    else if(i>=end && i>=0) indices.push(i);
  }
  return <div ref={ref} className={className+" continuous"} role="list" style={{height:height*count}}>
    {indices.map(i=>{
      const item=items[i]!;
      return <div key={item.id} role="listitem" aria-setsize={count} aria-posinset={i+1}
        style={{top:i*height,height}} onFocus={()=>setFocused(item.id)} onBlur={()=>setFocused(undefined)}>
        {children(item,i)}
      </div>;
    })}
  </div>;
}
