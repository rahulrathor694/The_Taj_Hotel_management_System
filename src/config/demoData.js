// Frontend-only fallback content used when no database is configured.
// It keeps `npm run dev` usable for UI work without seeding PostgreSQL/MySQL.
const DEMO_ROOM_TYPES = [
  {
    id: 1,
    name: "Standard Room",
    slug: "standard",
    description: "A calm, elegant room with modern comforts and a queen bed.",
    price: 6500,
    capacity: 2,
    size_sqm: 28,
    bed_type: "Queen",
    cover: { path: "/img/standard.jpg" },
    images: [{ path: "/img/standard.jpg" }, { path: "/img/standard-1.jpg" }],
    amenities: ["Wi-Fi", "Air conditioning", "Breakfast optional"],
  },
  {
    id: 2,
    name: "Deluxe Room",
    slug: "deluxe",
    description: "More space, refined interiors and a upgraded bathroom.",
    price: 9500,
    capacity: 3,
    size_sqm: 36,
    bed_type: "King",
    cover: { path: "/img/deluxe.jpg" },
    images: [{ path: "/img/deluxe.jpg" }, { path: "/img/deluxe-1.jpg" }],
    amenities: ["Wi-Fi", "Mini bar", "Breakfast included"],
  },
  {
    id: 3,
    name: "Premium Room",
    slug: "premium",
    description: "A spacious premium stay with lounge access and city views.",
    price: 13500,
    capacity: 3,
    size_sqm: 44,
    bed_type: "King",
    cover: { path: "/img/premium.jpg" },
    images: [{ path: "/img/premium.jpg" }, { path: "/img/premium-1.jpg" }],
    amenities: ["Wi-Fi", "Lounge access", "Bathtub"],
  },
  {
    id: 4,
    name: "Family Suite",
    slug: "family",
    description: "Two bedrooms and a living area for a comfortable family stay.",
    price: 18500,
    capacity: 5,
    size_sqm: 62,
    bed_type: "King + Twin",
    cover: { path: "/img/family.jpg" },
    images: [{ path: "/img/family.jpg" }, { path: "/img/family-1.jpg" }],
    amenities: ["Wi-Fi", "Kitchenette", "Breakfast included"],
  },
  {
    id: 5,
    name: "Royal Suite",
    slug: "suite",
    description: "A signature suite with a separate living room and butler service.",
    price: 28000,
    capacity: 4,
    size_sqm: 88,
    bed_type: "King",
    cover: { path: "/img/suite.jpg" },
    images: [{ path: "/img/suite.jpg" }, { path: "/img/suite-1.jpg" }],
    amenities: ["Wi-Fi", "Butler service", "Private dining"],
  },
];

const DEMO_GALLERY = [
  { id: 1, section: "FACILITY", title: "Swimming pool", image_path: "/img/pool.jpg", position: 1 },
  { id: 2, section: "DINING", title: "Fine dining", image_path: "/img/dining.jpg", position: 2 },
  { id: 3, section: "FACILITY", title: "Fitness centre", image_path: "/img/gym.jpg", position: 3 },
  { id: 4, section: "BANQUET", title: "Banquet hall", image_path: "/img/banquet.jpg", position: 4 },
  { id: 5, section: "FACILITY", title: "Parking", image_path: "/img/parking.jpg", position: 5 },
];

const DEMO_REVIEWS = [
  { id: 1, rating: 5, comment: "Warm hospitality and a beautifully maintained property.", customer_name: "Aarav S.", created_at: "2026-10-12" },
  { id: 2, rating: 5, comment: "The room was spacious and the breakfast was excellent.", customer_name: "Meera P.", created_at: "2026-09-28" },
  { id: 3, rating: 4, comment: "Quiet, comfortable and close to the city centre.", customer_name: "Rohan G.", created_at: "2026-08-15" },
];

const DEMO_OFFERS = [
  { id: 1, title: "Weekend Escape", code: "WEEKEND15", description: "Save 15% on weekend stays.", discount_type: "PERCENT", discount_value: 15, valid_from: "2026-01-01", valid_to: "2027-12-31" },
];

const DEMO_FAQS = [
  { question: "What time is check-in?", answer: "Check-in is from 2:00 PM and check-out is by 11:00 AM." },
  { question: "Is breakfast included?", answer: "Breakfast is included with Deluxe, Premium and Suite rooms." },
  { question: "Can I cancel a booking?", answer: "Yes, cancel from your bookings page before check-in, subject to the cancellation policy." },
];

module.exports = { DEMO_ROOM_TYPES, DEMO_GALLERY, DEMO_REVIEWS, DEMO_OFFERS, DEMO_FAQS };
