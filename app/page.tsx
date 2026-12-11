import HomeClient from "./HomeClient";
import { REPORTED_REPEAT_SHIPMENTS } from "@/lib/fafo-world/static-data";
import { staticFafoWorldRepository } from "@/lib/fafo-world/static-repository";

export default function Home() {
  const tickerItems = staticFafoWorldRepository.listGearDeployments().map(
    (deployment) => {
      const label = deployment.markerType === "gold-star-fafo"
        ? "Gold Star FAFO Deployed"
        : "FAFO Gear Deployed";

      const repeat = REPORTED_REPEAT_SHIPMENTS[deployment.id];
      const recognition = repeat
        ? ` - ${repeat.shipmentCount} shipments to the same supporter (owner-confirmed)`
        : "";
      return `${label} - ${deployment.city}, ${deployment.region}, ${deployment.country}${recognition}`;
    },
  );

  return <HomeClient tickerItems={tickerItems} />;
}