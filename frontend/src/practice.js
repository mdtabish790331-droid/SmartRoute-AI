const routes = [
  {
    name: "Fastest Route",
    distance: 15,
    duration: 30,
    toll: true,
  },

  {
    name: "No Toll Route",
    distance: 18,
    duration: 35,
    toll: false,
  },

  {
    name: "Scenic Route",
    distance: 22,
    duration: 42,
    toll: false,
  },
];

const selectedRoute = routes.find(
  (route) => route.name === "No Toll Route"
);

console.log(selectedRoute);