export type RemasteredProduct = Readonly<{
  id: string;
  title: string;
  collection: "Apparel" | "Accessories" | "FAFO Cares";
}>;

const PRINTIFY_STOREFRONT = "https://fafo-nation-hq.printify.me";

export const remasteredProducts: readonly RemasteredProduct[] = [
  { id: "29716703", title: "FAFO Cares Becca Beating Cancer Got your 6 Remastered T Shirt", collection: "FAFO Cares" },
  { id: "29713936", title: "FAFO Cares Becca Beating Cancer Phoenix Rising Remastered T Shirt", collection: "FAFO Cares" },
  { id: "29713724", title: "FAFO Cares Becca Beating Cancer Remastered T Shirt", collection: "FAFO Cares" },
  { id: "29396755", title: "FAFO Love: Becky Beating Cancer Remastered Fundraiser Shirt", collection: "FAFO Cares" },
  { id: "29392435", title: "FAFO Nation Creasy Clean Remastered Logo", collection: "Accessories" },
  { id: "29391448", title: "FAFO Nation Dont be the Cattle Remastered Coffee Mug", collection: "Accessories" },
  { id: "29391306", title: "FAFO Nation Glowing Grunt Remastered Coffee Mug", collection: "Accessories" },
  { id: "29390499", title: "FAFO Nation Basic Consequence Meter Remastered T Shirt", collection: "Apparel" },
  { id: "29390404", title: "FAFO Nation Basic Frag em All Remastered T Shirt", collection: "Apparel" },
  { id: "29390255", title: "FAFO Nation Basic Man in Black Remastered T Shirt", collection: "Apparel" },
  { id: "29390159", title: "FAFO Nation Basic No Refunds on Consequences Deaths Ace Remastered", collection: "Apparel" },
  { id: "29389939", title: "FAFO Nation Frag em All Deluxe Remastered T Shirt", collection: "Apparel" },
  { id: "29389736", title: "FAFO Nation Man in Black Deluxe Remastered T Shirt", collection: "Apparel" },
  { id: "29389607", title: "FAFO Nation No Refunds on Consequences Remastered T Shirt w/ v2.0 Arm Patches", collection: "Apparel" },
  { id: "29388558", title: "FAFO Nation Find Out Remastered Bottle Opener", collection: "Accessories" },
  { id: "29388508", title: "FAFO Nation Actions > Excuses Remastered Die-Cut Magnet", collection: "Accessories" },
  { id: "29388188", title: "FAFO Nation Stay Frosty Remastered Can Cooler", collection: "Accessories" },
  { id: "29388137", title: "FAFO Nation Glowing Grunt Remastered Glass, 1.5oz", collection: "Accessories" },
  { id: "29388088", title: "FAFO Nation Est 2016 Remastered Shot Glass, 1.5oz", collection: "Accessories" },
  { id: "29384497", title: "FAFO Nation Actions > Excuses Remastered Bottle Opener", collection: "Accessories" },
  { id: "29384335", title: "FAFO Nation The Creasy Remastered Faux Leather Patches (Engraving)", collection: "Accessories" },
  { id: "29384041", title: "FAFO Nation Est 2016 Remastered Die-Cut Magnets", collection: "Accessories" },
  { id: "29383914", title: "FAFO Nation Glowing Grunt Remastered Bottle Opener", collection: "Accessories" },
  { id: "29383342", title: "FAFO Roughneck Nation Remastered Magnet", collection: "Accessories" },
  { id: "29153058", title: "FAFO No Refunds on Consequences Deluxe Remastered Edition. W/ v2.0 arm patches", collection: "Apparel" },
  { id: "29151676", title: "FAFO Nation Consequence Meter Remastered Hoodie", collection: "Apparel" },
  { id: "29149691", title: "FAFO Nation No Refunds Basic Remastered T w/ Clean Red logo", collection: "Apparel" },
] as const;

export const remasteredProductUrl = (id: string) =>
  `${PRINTIFY_STOREFRONT}/product/${id}`;
