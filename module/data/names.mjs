/** Names for generated people: a mix from across the Inner Sphere, any first name with any last name. */
const FIRST = `Adaeze Adrian Aiko Alaric Aleksei Amara Anastasia Anders Anneke Arjun Astrid Bao Beatriz Bjorn Brynn Caleb Camila Cassius Chandra Chiyo Conor Dalia Dario Demetrius Devika Dmitri Eamon Elena Emeka Emre
Esther Farah Felix Fiona Gareth Giselle Goran Grace Hana Hassan Helga Hiro Ilse Imani Ingrid Isamu Ivana Jacinta Jamal Jia Joaquin Jorah Kaito Kamala Karim Katya Keiko Kenji Kofi Lars Leila Leon Liang Linnea Lucia
Magnus Mahmoud Malia Marcus Marisol Mei Mikhail Mira Mohan Nadia Naomi Natasha Niamh Nikolai Noor Octavia Olga Omar Oskar Paloma Pavel Petra Priya Quinn Rafael Rashid Ravi Renata Rhys Rosa Rowan Sabine Samira Sanjay
Sean Selene Shiro Signe Soren Stefan Sven Tadeo Takeshi Tamsin Tariq Tatiana Teodor Thandi Tomas Umar Ursula Valentina Viktor Wei Willem Xiulan Yara Yasmin Yuki Yusuf Zainab Zoya`.split(/\s+/);
const LAST = `Abara Adeyemi Akiyama Al-Rashid Andersen Arslan Banerjee Bauer Beaumont Bergstrom Blackwood Bogdan Brandt Calderon Campbell Castellanos Chandrasekhar Chen Cho Costa Dacosta Dalgaard Desai Dietrich Dragomir Dubois
Eriksen Espinoza Falk Farouk Fischer Fitzgerald Fontaine Gallagher Ganbold Garza Goldberg Gupta Haddad Halvorsen Hamilton Hargrove Hashimoto Hassani Hoffman Huang Ibarra Ishikawa Ivanova Jankowski Johansson Kaminski Kapoor
Kato Keller Khan Kimathi Kirov Kovacs Kruger Larsson Laurent Lindqvist Liu Lopez MacLeod Maddox Mahoney Marchetti Mbeki Mendoza Moreau Morozov Mwangi Nakamura Nakata Navarro Ngo Nkosi Novak OBrien Okafor Oduya Okonkwo
Olsen Orlov Ortega Osei Palmer Park Patel Petrov Pham Pierce Quintero Radev Ramirez Rasmussen Reyes Richter Rossi Sakamoto Saito Santos Schneider Sharma Singh Sokolov Steele Suzuki Takahashi Tanaka Tran Vance Vargas
Vasquez Volkov Wagner Walker Watanabe Winters Yamamoto Yilmaz Zhang Ziegler`.split(/\s+/).map(n => n === 'OBrien' ? "O'Brien" : n);

const pick = (list) => list[Math.floor(Math.random() * list.length)];

/** A name nobody in `taken` (a Set, which it joins) has, as far as there are any left. */
export function randomName(taken = new Set()) {
  let name;
  for (let tries = 0; tries < 200; tries++) if (!taken.has(name = `${pick(FIRST)} ${pick(LAST)}`)) break;
  taken.add(name);
  return name;
}
