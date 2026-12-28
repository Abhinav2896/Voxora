import type { Customer, Technician, WaitingListEntry } from "../types/index";
export const customers: Customer[] = [
  ["Priya Mehta", "Air conditioner", "Sector 22", "Chandigarh", "Hinglish"],
  ["Arjun Kapoor", "Refrigerator", "Sector 70", "Mohali", "English"],
  ["Neha Gupta", "Washing machine", "Sector 11", "Panchkula", "Hindi"],
  ["Rohan Malhotra", "Microwave", "Sector 35", "Chandigarh", "English"],
  ["Simran Kaur", "Television", "Phase 7", "Mohali", "Hinglish"],
  ["Aditya Joshi", "Water purifier", "Sector 8", "Chandigarh", "Hindi"],
  ["Kavita Sharma", "Geyser", "Sector 15", "Panchkula", "Hinglish"],
  ["Ishaan Batra", "Air conditioner", "Phase 3B2", "Mohali", "Hindi"],
  ["Aisha Khan", "Refrigerator", "Sector 44", "Chandigarh", "English"],
  ["Manish Arora", "Microwave", "Sector 9", "Panchkula", "Hinglish"],
  ["Nisha Sethi", "Air conditioner", "Sector 21", "Chandigarh", "English"],
  ["Kabir Bajaj", "Refrigerator", "Phase 5", "Mohali", "Hinglish"],
  ["Riya Anand", "Washing machine", "Sector 4", "Panchkula", "Hindi"],
  ["Sanjay Gill", "Microwave", "Sector 16", "Chandigarh", "English"],
].map(([name, appliance, locality, city, language], i) => ({
  id: `CUS${String(i + 1).padStart(3, "0")}`,
  name,
  appliance,
  address: `House ${124 + i * 23}, ${locality}, ${city}`,
  locality,
  city,
  language,
  phone: `+91 98XXX XX${212 + 37 * i}`,
  optedOut: false,
}));
export const technicians: Technician[] = [
  { id: "TEC001", name: "Rahul Sharma", skills: ["Air conditioner", "Microwave", "Geyser"] },
  {
    id: "TEC002",
    name: "Aman Verma",
    skills: ["Refrigerator", "Television", "Air conditioner", "Washing machine"],
  },
  {
    id: "TEC003",
    name: "Vikram Singh",
    skills: ["Washing machine", "Water purifier", "Air conditioner"],
  },
];
export const waiting: WaitingListEntry[] = customers
  .slice(10)
  .map((c, slot) => ({ customerId: c.id, slot }));
