// ສະແດງເພງປັດຈຸບັນ ແລະ ຄິວ (ໃຊ້ທັງ 2 ໜ້າ)
function render({ current, queue }) {
  document.getElementById('now').textContent = current ? current.title : 'ຍັງບໍ່ມີເພງ';
  const list = document.getElementById('queue');
  list.replaceChildren(...queue.map(s => {
    const li = document.createElement('li');
    li.textContent = s.title; // textContent ປ້ອງກັນການແຊກ HTML
    return li;
  }));
}
