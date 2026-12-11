export const DEMO_COLLECTION = {
  id: "gid://shopify/Collection/1",
  handle: "complete-the-look-demo",
  title: "Complete the Look - Demo",
};

export const OTHER_COLLECTION = {
  id: "gid://shopify/Collection/2",
  handle: "general-catalog",
  title: "General Catalog",
};

export function makeProduct({
  idNum,
  title,
  handle,
  productType,
  vendor = "StyleCo",
  price,
  inventoryQuantity = 10,
  availableForSale = inventoryQuantity > 0,
  status = "ACTIVE",
  publishedToOnlineStore = true,
  currencyCode = "INR",
  collections = [DEMO_COLLECTION],
  tags = ["casual", "demo"],
  variants = null,
}) {
  const id = `gid://shopify/Product/${idNum}`;
  const variantList = variants || [
    {
      id: `gid://shopify/ProductVariant/${idNum}01`,
      numericId: `${idNum}01`,
      title: "Default Title",
      price: Number(price).toFixed(2),
      currencyCode,
      inventoryQuantity,
      availableForSale,
    },
  ];

  return {
    id,
    title,
    handle:
      handle ||
      title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, ""),
    productType,
    vendor,
    tags,
    collections,
    status,
    publishedToOnlineStore,
    image: {
      url: `https://cdn.shopify.com/s/files/1/${idNum}.jpg`,
      alt: title,
    },
    currencyCode,
    variants: variantList,
  };
}

export const classicCasualShirt = makeProduct({
  idNum: 1001,
  title: "Classic Casual Shirt",
  productType: "Shirt",
  vendor: "StyleCo",
  price: 2000,
  inventoryQuantity: 20,
  tags: ["casual", "menswear", "top"],
});

export const casualChinos = makeProduct({
  idNum: 1002,
  title: "Casual Chinos",
  productType: "Pants",
  vendor: "StyleCo",
  price: 2500,
  inventoryQuantity: 15,
  tags: ["casual", "menswear", "bottom"],
});

export const leatherBelt = makeProduct({
  idNum: 1003,
  title: "Leather Belt",
  productType: "Belt",
  vendor: "StyleCo",
  price: 1200,
  inventoryQuantity: 10,
  tags: ["casual", "accessories"],
});

export const whiteSneakers = makeProduct({
  idNum: 1004,
  title: "White Sneakers",
  productType: "Shoes",
  vendor: "StyleCo",
  price: 2800,
  inventoryQuantity: 12,
  tags: ["casual", "footwear"],
});

export const classicWatch = makeProduct({
  idNum: 1005,
  title: "Classic Watch",
  productType: "Watch",
  vendor: "StyleCo",
  price: 1800,
  inventoryQuantity: 8,
  tags: ["casual", "accessories"],
});

export const casualSunglasses = makeProduct({
  idNum: 1006,
  title: "Casual Sunglasses",
  productType: "Sunglasses",
  vendor: "StyleCo",
  price: 1500,
  inventoryQuantity: 10,
  tags: ["casual", "accessories"],
});

export const cottonCap = makeProduct({
  idNum: 1007,
  title: "Cotton Cap",
  productType: "Cap",
  vendor: "StyleCo",
  price: 1100,
  inventoryQuantity: 0,
  availableForSale: false,
  tags: ["casual", "accessories"],
});

export const luxuryJacket = makeProduct({
  idNum: 1008,
  title: "Luxury Jacket",
  productType: "Jacket",
  vendor: "StyleCo",
  price: 5000,
  inventoryQuantity: 10,
  tags: ["outerwear", "luxury"],
});

export const basicSocks = makeProduct({
  idNum: 1009,
  title: "Basic Socks",
  productType: "Socks",
  vendor: "StyleCo",
  price: 300,
  inventoryQuantity: 20,
  tags: ["casual", "basics"],
});

export const sportsShoes = makeProduct({
  idNum: 1010,
  title: "Sports Shoes",
  productType: "Shoes",
  vendor: "OtherBrand",
  price: 2500,
  inventoryQuantity: 10,
  collections: [OTHER_COLLECTION],
  tags: ["athletic", "footwear"],
});

// Additional edge-case test fixtures
export const otherBrandAllowedCollectionProduct = makeProduct({
  idNum: 1011,
  title: "Partner Canvas Tote",
  productType: "Bag",
  vendor: "PartnerBrand",
  price: 2200,
  inventoryQuantity: 5,
  collections: [DEMO_COLLECTION],
  tags: ["casual", "accessories"],
});

export const exactMinPriceBoundaryProduct = makeProduct({
  idNum: 1012,
  title: "Minimalist Cardholder",
  productType: "Accessories",
  vendor: "StyleCo",
  price: 1000, // Exact 50% of 2000
  inventoryQuantity: 5,
});

export const exactMaxPriceBoundaryProduct = makeProduct({
  idNum: 1013,
  title: "Tailored Blazer",
  productType: "Jacket",
  vendor: "StyleCo",
  price: 3000, // Exact 150% of 2000
  inventoryQuantity: 5,
});

export const draftProduct = makeProduct({
  idNum: 1014,
  title: "Draft Loafers",
  productType: "Shoes",
  vendor: "StyleCo",
  price: 2200,
  inventoryQuantity: 5,
  status: "DRAFT",
});

export const unpublishedProduct = makeProduct({
  idNum: 1015,
  title: "Unpublished Loafers",
  productType: "Shoes",
  vendor: "StyleCo",
  price: 2200,
  inventoryQuantity: 5,
  status: "ACTIVE",
  publishedToOnlineStore: false,
});

export const differentCurrencyProduct = makeProduct({
  idNum: 1016,
  title: "USD Belt",
  productType: "Belt",
  vendor: "StyleCo",
  price: 2000,
  inventoryQuantity: 10,
  currencyCode: "USD",
});

export const multiVariantProduct = makeProduct({
  idNum: 1017,
  title: "Multi-Variant Denim",
  productType: "Pants",
  vendor: "StyleCo",
  price: 2400,
  variants: [
    {
      id: "gid://shopify/ProductVariant/101701",
      numericId: "101701",
      title: "30 / Out of Stock",
      price: "2400.00",
      currencyCode: "INR",
      inventoryQuantity: 0,
      availableForSale: false,
    },
    {
      id: "gid://shopify/ProductVariant/101702",
      numericId: "101702",
      title: "32 / Too Expensive",
      price: "4500.00",
      currencyCode: "INR",
      inventoryQuantity: 5,
      availableForSale: true,
    },
    {
      id: "gid://shopify/ProductVariant/101703",
      numericId: "101703",
      title: "34 / Eligible",
      price: "2400.00",
      currencyCode: "INR",
      inventoryQuantity: 7,
      availableForSale: true,
    },
  ],
});

export const SAMPLE_DATASET = [
  classicCasualShirt,
  casualChinos,
  leatherBelt,
  whiteSneakers,
  classicWatch,
  casualSunglasses,
  cottonCap,
  luxuryJacket,
  basicSocks,
  sportsShoes,
];

