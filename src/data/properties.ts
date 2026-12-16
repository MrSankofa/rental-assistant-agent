import { Property } from "../types/property";

export const properties: Record<string, Property> = {
  virginia: {
    name: "Detroit Rental",
    address: "Virginia Park St",
    city: "Detroit",
    state: "MI",
    zipCode: "",

    available: false,
    anticipatedAvailableFrom: "2026-12-26",
    rent: null, // No active vacancy or advertised rent.

    bedrooms: 3,
    bathrooms: 1,

    utilitiesIncluded: true,
    parking: "Free parking behind the house",
    leaseTerm: "12 months, 6 months, or month-to-month",

    applicationUrl: "", // No application URL while no vacancy exists.
    applicationAvailableFrom: null,

    showingUrl: "",
  },

  ziegler: {
    name: "Dearborn Heights Rental",
    address: "4932 Ziegler St",
    city: "Dearborn Heights",
    state: "MI",
    zipCode: "48125",

    available: true,

  
    rent: 1550,

    bedrooms: 3,
    bathrooms: 1,

    utilitiesIncluded: false,
    parking: "Driveway and two-car garage",
    leaseTerm: "12 months",

    // Applications are offered only through verified staff-controlled links.
    // A Zillow listing URL is not automatically an application URL.
    applicationUrl: "",
    applicationAvailableFrom: null,

    showingUrl:
      "https://calendly.com/altruistic-re/dearborn-heights-rental",
  },
};