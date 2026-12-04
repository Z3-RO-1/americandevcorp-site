const states = {
  AL: ["Alabama", "Birmingham", "Huntsville", "Mobile", "Montgomery"],
  AK: ["Alaska", "Anchorage", "Fairbanks", "Juneau"],
  AZ: ["Arizona", "Phoenix", "Tucson", "Mesa", "Scottsdale"],
  AR: ["Arkansas", "Little Rock", "Fayetteville", "Fort Smith"],
  CA: ["California", "Los Angeles", "San Diego", "San Francisco", "San Jose", "Sacramento", "Fresno", "Oakland"],
  CO: ["Colorado", "Denver", "Colorado Springs", "Aurora", "Fort Collins"],
  CT: ["Connecticut", "Bridgeport", "Hartford", "New Haven", "Stamford"],
  DE: ["Delaware", "Wilmington", "Dover", "Newark"],
  FL: ["Florida", "Jacksonville", "Miami", "Tampa", "Orlando", "St. Petersburg", "Tallahassee"],
  GA: ["Georgia", "Atlanta", "Augusta", "Columbus", "Savannah"],
  HI: ["Hawaii", "Honolulu", "Hilo", "Kailua", "Kahului"],
  ID: ["Idaho", "Boise", "Meridian", "Nampa", "Idaho Falls"],
  IL: ["Illinois", "Chicago", "Aurora", "Rockford", "Springfield"],
  IN: ["Indiana", "Indianapolis", "Fort Wayne", "Evansville", "South Bend"],
  IA: ["Iowa", "Des Moines", "Cedar Rapids", "Davenport", "Sioux City"],
  KS: ["Kansas", "Wichita", "Overland Park", "Kansas City", "Topeka"],
  KY: ["Kentucky", "Louisville", "Lexington", "Bowling Green", "Owensboro"],
  LA: ["Louisiana", "New Orleans", "Baton Rouge", "Shreveport", "Lafayette"],
  ME: ["Maine", "Portland", "Lewiston", "Bangor", "Augusta"],
  MD: ["Maryland", "Baltimore", "Frederick", "Rockville", "Annapolis"],
  MA: ["Massachusetts", "Boston", "Worcester", "Springfield", "Cambridge"],
  MI: ["Michigan", "Detroit", "Grand Rapids", "Warren", "Ann Arbor", "Lansing"],
  MN: ["Minnesota", "Minneapolis", "St. Paul", "Rochester", "Duluth"],
  MS: ["Mississippi", "Jackson", "Gulfport", "Southaven", "Hattiesburg"],
  MO: ["Missouri", "Kansas City", "St. Louis", "Springfield", "Columbia"],
  MT: ["Montana", "Billings", "Missoula", "Great Falls", "Bozeman"],
  NE: ["Nebraska", "Omaha", "Lincoln", "Bellevue", "Grand Island"],
  NV: ["Nevada", "Las Vegas", "Henderson", "Reno", "Carson City"],
  NH: ["New Hampshire", "Manchester", "Nashua", "Concord", "Dover"],
  NJ: ["New Jersey", "Newark", "Jersey City", "Paterson", "Trenton", "Atlantic City"],
  NM: ["New Mexico", "Albuquerque", "Las Cruces", "Rio Rancho", "Santa Fe"],
  NY: ["New York", "New York City", "Buffalo", "Rochester", "Yonkers", "Albany", "Syracuse"],
  NC: ["North Carolina", "Charlotte", "Raleigh", "Greensboro", "Durham", "Winston-Salem"],
  ND: ["North Dakota", "Fargo", "Bismarck", "Grand Forks", "Minot"],
  OH: ["Ohio", "Columbus", "Cleveland", "Cincinnati", "Toledo", "Akron", "Dayton"],
  OK: ["Oklahoma", "Oklahoma City", "Tulsa", "Norman", "Broken Arrow"],
  OR: ["Oregon", "Portland", "Eugene", "Salem", "Gresham", "Bend", "Medford"],
  PA: ["Pennsylvania", "Philadelphia", "Pittsburgh", "Allentown", "Erie", "Harrisburg"],
  RI: ["Rhode Island", "Providence", "Warwick", "Cranston", "Newport"],
  SC: ["South Carolina", "Charleston", "Columbia", "North Charleston", "Greenville"],
  SD: ["South Dakota", "Sioux Falls", "Rapid City", "Aberdeen", "Pierre"],
  TN: ["Tennessee", "Nashville", "Memphis", "Knoxville", "Chattanooga"],
  TX: ["Texas", "Houston", "San Antonio", "Dallas", "Austin", "Fort Worth", "El Paso", "Arlington", "Corpus Christi"],
  UT: ["Utah", "Salt Lake City", "West Valley City", "Provo", "Ogden", "St. George"],
  VT: ["Vermont", "Burlington", "South Burlington", "Rutland", "Montpelier"],
  VA: ["Virginia", "Virginia Beach", "Norfolk", "Chesapeake", "Richmond", "Arlington", "Alexandria"],
  WA: ["Washington", "Seattle", "Spokane", "Tacoma", "Vancouver", "Bellevue", "Olympia"],
  WV: ["West Virginia", "Charleston", "Huntington", "Morgantown", "Parkersburg"],
  WI: ["Wisconsin", "Milwaukee", "Madison", "Green Bay", "Kenosha"],
  WY: ["Wyoming", "Cheyenne", "Casper", "Laramie", "Gillette"],
  DC: ["District of Columbia", "Washington"]
};

export const marketDirectoryLocations = Object.entries(states).map(([stateCode, values]) => {
  const [stateName, ...cities] = values;
  return {
    state_code: stateCode,
    state_name: stateName,
    cities: cities.map((city) => {
      const isPortlandOregon = stateCode === "OR" && city === "Portland";
      return {
        city,
        state_code: stateCode,
        state_name: stateName,
        cover_status: isPortlandOregon ? "ready" : "coming_soon",
        cover_asset: isPortlandOregon ? "PortlandDiscoverCover" : "",
        cover_url: ""
      };
    })
  };
});
