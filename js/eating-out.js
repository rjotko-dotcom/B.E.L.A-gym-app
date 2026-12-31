/* Eating out (17.1): dishes he meets in a canteen, a café or at someone's
   table, as an ordinary plate: kcal, protein, carbs, fat. Rounded typical
   values for a normal restaurant portion with its usual sauce or side; a
   real plate can be a quarter off either way, and the app says so.
   Pure data and arithmetic, no DOM. */
(function () {
  'use strict';
  const D = (id, name, note, kcal, protein, carbs, fat, words) => ({ id, name, note, kcal, protein, carbs, fat, words: words || '' });
  const GROUPS = [
    ['Lithuanian', [
      D('cepelinai', 'Cepelinai', '2 with meat and sour cream sauce', 950, 32, 105, 45, 'didzkukuliai zeppelins dumplings'),
      D('saltibarsciai', 'Šaltibarščiai', 'a bowl with hot potatoes', 430, 16, 50, 18, 'cold beet soup pink'),
      D('kibinai', 'Kibinas', '1 with meat', 480, 18, 45, 25, 'kibinai kybyn pastry'),
      D('dienos-pietus', 'Dienos pietūs', 'soup, a meat main and a side', 900, 42, 90, 41, 'lunch of the day daily'),
      D('karbonadas', 'Karbonadas', 'breaded pork, potatoes, salad', 850, 42, 65, 47, 'schnitzel pork chop'),
      D('kotletas', 'Kotletas su bulvėmis', 'mince patty, mash, salad', 700, 32, 58, 38, 'cutlet meatball mash'),
      D('kugelis', 'Kugelis', 'potato bake with sour cream', 650, 17, 62, 37, 'bulviu plokstainis potato pudding'),
      D('blynai', 'Bulviniai blynai', 'potato pancakes, sour cream', 700, 13, 70, 41, 'potato pancakes'),
      D('varskeciai', 'Varškėčiai', 'curd pancakes, sour cream, jam', 580, 28, 62, 24, 'curd cheese pancakes'),
      D('koldunai', 'Koldūnai', 'meat dumplings, sour cream', 700, 30, 72, 32, 'dumplings pelmeni'),
      D('balandeliai', 'Balandėliai', '2 cabbage rolls with sauce', 520, 27, 42, 28, 'cabbage rolls'),
      D('kepta-duona', 'Kepta duona', 'fried bread with cheese sauce', 650, 17, 55, 40, 'fried bread garlic beer snack'),
    ]],
    ['Fast food', [
      D('kebabas', 'Kebabas', 'in a wrap with sauce', 850, 42, 78, 41, 'kebab doner wrap'),
      D('kebab-plate', 'Kebabas lėkštėje', 'meat, fries, salad, sauce', 1050, 50, 85, 57, 'kebab plate box'),
      D('burger', 'Burger', 'a restaurant one, no fries', 750, 38, 50, 44, 'mesainis hamburger cheeseburger'),
      D('burger-fries', 'Burger and fries', 'a restaurant one with fries', 1130, 43, 98, 63, 'mesainis bulvytes meal'),
      D('fries', 'Fries', 'a side portion', 380, 5, 48, 19, 'bulvytes chips french'),
      D('chicken-fried', 'Fried chicken', '3 pieces', 720, 48, 28, 46, 'vistiena kfc wings'),
      D('hotdog', 'Hot dog', 'with sauces', 420, 14, 38, 24, 'desrainis'),
      D('fish-chips', 'Fish and chips', 'battered fish, fries, sauce', 980, 40, 92, 50, 'zuvis'),
    ]],
    ['Restaurant', [
      D('pizza', 'Pizza', 'a whole 30 cm', 1050, 45, 125, 41, 'pica margherita pepperoni'),
      D('pasta-cream', 'Creamy pasta', 'carbonara and the like', 920, 32, 90, 48, 'makaronai carbonara alfredo'),
      D('pasta-tomato', 'Tomato or meat pasta', 'bolognese and the like', 720, 33, 92, 24, 'makaronai bolognese spaghetti'),
      D('sushi', 'Sushi', 'a 12-piece set', 600, 26, 92, 14, 'rolls maki'),
      D('steak', 'Steak and potatoes', '250 g beef with a side', 850, 58, 45, 48, 'kepsnys jautiena beef'),
      D('salmon', 'Grilled fish', 'salmon with a side', 650, 42, 38, 36, 'lasisa zuvis salmon'),
      D('chicken-grill', 'Grilled chicken', 'with rice or potatoes', 620, 48, 58, 21, 'vistiena rice'),
      D('caesar', 'Caesar salad', 'with chicken and dressing', 580, 38, 22, 37, 'salotos cezario salad'),
      D('ramen', 'Ramen', 'a bowl with pork and egg', 750, 35, 82, 31, 'noodle soup'),
      D('wok', 'Wok noodles', 'with chicken', 780, 35, 95, 28, 'asian noodles pad thai'),
      D('curry', 'Curry and rice', 'chicken in a creamy sauce', 880, 40, 95, 37, 'indian tikka masala'),
      D('burrito', 'Burrito', 'meat, rice, beans, cheese', 850, 40, 92, 36, 'mexican tacos'),
    ]],
  ];
  const DISHES = GROUPS.reduce((all, g) => all.concat(g[1]), []);
  const SIZES = [['s', 'Small', 0.7], ['n', 'Normal', 1], ['l', 'Large', 1.35]];
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const byId = (id) => DISHES.find((d) => d.id === id) || null;
  const r10 = (n) => Math.round(n / 10) * 10;
  function estimate(id, size) {
    const d = byId(id);
    if (!d) return null;
    const s = SIZES.find((x) => x[0] === size) || SIZES[1];
    const kcal = r10(d.kcal * s[2]);
    return { name: d.name + ' · ' + s[1].toLowerCase() + ' plate, about', kcal, protein: Math.round(d.protein * s[2]),
      carbs: Math.round(d.carbs * s[2]), fat: Math.round(d.fat * s[2]), low: r10(kcal * 0.8), high: r10(kcal * 1.25) };
  }
  function search(q) {
    const words = fold(q).split(/\s+/).filter(Boolean);
    if (!words.length) return DISHES;
    return DISHES.filter((d) => { const t = fold(d.name + ' ' + d.note + ' ' + d.words); return words.every((w) => t.includes(w)); });
  }
  window.BelaEatOut = { GROUPS, DISHES, SIZES, byId, estimate, search };
})();
