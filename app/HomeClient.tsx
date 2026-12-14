"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import Header from "./Header";
import { InteractiveLink } from "./components/InteractiveLink";
import LoadingScreen from "./LoadingScreen";
import { FafoHomepageRails } from "../components/navigation/FafoHomepageRails";
import heroBanner from "../assets/hero/FAFO_Nation_Homepage_Landscape_Banner_8K_WEB_High_Quality.webp";

const WELCOME_AUDIO =
  "/assets/audio/fafo-nation-welcome-friend.mp3";


const PILLARS = [
  { number: "01", title: "Community", description: "Built by people who show up, stand together, and understand that a strong community is earned through loyalty, contribution, and action." },
  { number: "02", title: "Purpose", description: "FAFO Nation exists to build something bigger than a name—supporting our community, recognizing those who contribute, and turning shared values into real impact." },
  { number: "03", title: "Consequences", description: "Actions matter. Choices matter. FAFO Nation stands for accountability, resilience, and owning the consequences of the path you choose." },
];

export default function HomeClient({ tickerItems }: { tickerItems: string[] }) {
  const [tickerPaused, setTickerPaused] = useState(false);
  const welcomeAudioRef = useRef<HTMLAudioElement | null>(null);
  const [welcomeActive, setWelcomeActive] = useState(false);

  const handleWelcome = () => {
    if (welcomeActive) return;
    setWelcomeActive(true);
    const audio = welcomeAudioRef.current ?? new Audio(WELCOME_AUDIO);
    welcomeAudioRef.current = audio;
    audio.currentTime = 0;
    audio.play().catch(() => {});
    window.setTimeout(() => {
      document.getElementById("home-content")?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 400);
    const unlockButton = () => setWelcomeActive(false);
    audio.addEventListener("ended", unlockButton, { once: true });
    window.setTimeout(() => setWelcomeActive(false), 5000);
  };

  return (
    <>
      <LoadingScreen />
      <main className="min-h-screen text-white">
        <h1 className="sr-only">FAFO Nation™</h1>
        <section
          aria-label="Recently Deployed activity"
          data-fafo-deployment-ticker="public-gear"
          className="relative z-50 flex h-10 w-full items-stretch overflow-hidden border-b border-red-600/40 bg-black"
        >
          <div className="flex shrink-0 items-center gap-2 border-r border-red-900 px-2 sm:px-4">
            <span aria-hidden="true" className="h-2 w-2 rounded-full bg-[#D4AF37]" />
            <span className="text-[9px] font-black uppercase tracking-wide text-[#D4AF37] sm:text-xs">
              Recently Deployed
            </span>
          </div>

          <div
            tabIndex={0}
            aria-label="Public gear deployment locations"
            className={`flex min-w-0 flex-1 items-center ${tickerPaused ? "overflow-x-auto" : "overflow-hidden motion-reduce:overflow-x-auto"}`}
          >
            {tickerItems.length > 0 ? (
              <div
                className="fafo-deployment-marquee flex w-max shrink-0 items-center whitespace-nowrap"
                style={{ animation: tickerPaused ? "none" : undefined }}
              >
                {[...tickerItems, ...tickerItems].map((item, index) => (
                  <span
                    key={`${item}-${index}`}
                    aria-hidden={index >= tickerItems.length ? true : undefined}
                    className={`shrink-0 items-center ${index >= tickerItems.length ? (tickerPaused ? "hidden" : "flex motion-reduce:hidden") : "flex"}`}
                  >
                    <span className="fafo-ticker-red px-5 text-[10px] font-black uppercase tracking-wide sm:text-xs">
                      {item}
                    </span>
                    <span aria-hidden="true" className="fafo-ticker-leaf-gold">&#9670;</span>
                  </span>
                ))}
              </div>
            ) : (
              <span className="px-4 text-xs text-neutral-400">No public deployments to display.</span>
            )}
          </div>

          {tickerItems.length > 0 && (
            <button
              type="button"
              onClick={() => setTickerPaused((value) => !value)}
              aria-label={tickerPaused ? "Resume deployment ticker" : "Pause deployment ticker"}
              className="shrink-0 border-l border-neutral-800 px-2 text-xs text-[#D4AF37]"
            >
              {tickerPaused ? "Play" : "Pause"}
            </button>
          )}

          <Link
            href="/recently-deployed"
            className="flex shrink-0 items-center border-l border-[#D4AF37]/30 px-2 text-[9px] font-black uppercase text-[#D4AF37] transition hover:bg-red-950 sm:px-4 sm:text-xs"
          >
            <span className="hidden md:inline">View All Deployments</span>
            <span className="md:hidden">View All</span>
          </Link>
        </section>

        <Header />

        <section
          aria-label="FAFO Nation cinematic homepage"
          data-fafo-home-hero="approved-landscape"
          className="relative w-full overflow-hidden bg-black"
        >
          <Image
            src={heroBanner}
            alt="Sgt Swagger overlooking a mountain lake beneath a crimson moon, with Canadian and American flags. More than a name. A warning."
            priority
            sizes="100vw"
            className="block h-auto w-full"
          />
        </section>

        <div data-fafo-home-navigation className="w-full min-w-0 bg-black px-3 py-6 sm:px-5">
          <FafoHomepageRails />
        </div>

        <div className="flex justify-center bg-black px-5 py-4">
          <InteractiveLink
            variant="fafo"
            size="hero"
            onClick={handleWelcome}
            disabled={welcomeActive}
          >
            Welcome to FAFO, Friend
          </InteractiveLink>
        </div>

        <section id="home-content" aria-labelledby="what-is-fafo-heading" className="relative overflow-hidden border-t border-white/10 px-5 py-24 sm:px-10 sm:py-32 lg:px-16 lg:py-40">
          <div aria-hidden="true" className="pointer-events-none absolute left-1/2 top-0 h-[500px] w-[900px] max-w-full -translate-x-1/2 bg-[radial-gradient(circle,rgba(127,29,29,0.20)_0%,rgba(0,0,0,0)_68%)]" />
          <div className="relative z-10 mx-auto w-full max-w-7xl">
            <div className="max-w-4xl">
              <p className="text-xs font-black uppercase tracking-[0.32em] text-red-600 sm:text-sm">The Nation</p>
              <h2 id="what-is-fafo-heading" className="mt-5 text-4xl font-black uppercase leading-[0.95] tracking-[-0.04em] text-white sm:text-6xl lg:text-8xl">
                What Is
                <span className="block text-white/35">FAFO Nation?</span>
              </h2>
              <div className="mt-8 h-px w-20 bg-red-600 sm:mt-10" />
              <p className="mt-8 max-w-3xl text-base font-medium leading-8 text-white/65 sm:text-lg sm:leading-9">
                FAFO Nation is a community built around accountability, resilience, loyalty, and action. It is a place for people who believe words mean something, actions have consequences, and strong communities are built by those willing to contribute.
              </p>
            </div>
            <div className="mt-16 grid border-t border-white/15 sm:mt-24 lg:grid-cols-3">
              {PILLARS.map((pillar) => (
                <article key={pillar.number} className="group relative border-b border-white/15 py-10 transition-colors duration-300 hover:bg-neutral-950 lg:border-b-0 lg:border-r lg:px-8 lg:py-14 lg:first:pl-0 lg:last:border-r-0 lg:last:pr-0">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black tracking-[0.24em] text-red-600">{pillar.number}</span>
                    <span aria-hidden="true" className="text-xl text-white/20 transition-all duration-300 group-hover:translate-x-1 group-hover:text-red-600">+</span>
                  </div>
                  <h3 className="mt-8 text-2xl font-black uppercase tracking-[-0.02em] text-white sm:text-3xl">{pillar.title}</h3>
                  <p className="mt-5 max-w-md text-sm leading-7 text-white/55 sm:text-base">{pillar.description}</p>
                  <div className="mt-8 h-px w-0 bg-red-600 transition-all duration-500 group-hover:w-full" />
                </article>
              ))}
            </div>
            <div className="mt-20 border-l-2 border-red-600 pl-6 sm:mt-28 sm:pl-8">
              <p className="max-w-4xl text-xl font-black uppercase leading-tight tracking-[-0.02em] text-white sm:text-3xl lg:text-4xl">
                <span className="block">Different Backgrounds</span>
                <span className="block">All Different Stories</span>
                <span className="block text-white/40">One Nation Built by Those Who Show Up</span>
              </p>
            </div>
          </div>
        </section>
      </main>

      <style jsx global>{`
        .fafo-force-gold {
          color: #D4AF37 !important;
          -webkit-text-fill-color: #D4AF37 !important;
          background: transparent !important;
          forced-color-adjust: none !important;
        }
        .fafo-ticker-red {
          color: #F87171 !important;
          -webkit-text-fill-color: #F87171 !important;
          forced-color-adjust: none !important;
        }
        .fafo-ticker-leaf-gold {
          color: #D4AF37 !important;
          -webkit-text-fill-color: #D4AF37 !important;
          forced-color-adjust: none !important;
        }

        @keyframes fafo-deployment-scroll {
          from { transform: translateX(0); }
          to { transform: translateX(-50%); }
        }
        .fafo-deployment-marquee {
          animation: fafo-deployment-scroll 32s linear infinite;
          will-change: transform;
        }
        .fafo-deployment-marquee:hover { animation-play-state: paused; }
        @media (prefers-reduced-motion: reduce) {
          .fafo-deployment-marquee { animation: none; }
          .fafo-deployment-marquee { transform: none; }
        }
      `}</style>
    </>
  );
}
