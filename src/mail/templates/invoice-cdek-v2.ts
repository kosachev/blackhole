import { escapeHtml } from "./escape-html";

export type InvoiceCdekV2Params = {
  name: string;
  address: string;
  phone: string;
  email: string;
  delivery_type: string;
  order_number: string;
  goods: {
    name: string;
    quantity: number;
    price: number;
    sum: number;
  }[];
  total_price: number;
  discount?: string;
  discounted_price: number;
  prepayment: number;
  PaymentURL: string;
  is_gerdacollection: boolean;
};

export function renderInvoiceCdekV2(params: InvoiceCdekV2Params): string {
  const goods = params.goods
    .map(
      (item) => `                <tr>
                  <td>${escapeHtml(item.name)}</td>
                  <td>${escapeHtml(item.price)}</td>
                  <td>${escapeHtml(item.quantity)}</td>
                  <td>${escapeHtml(item.sum)}</td>
                </tr>
`,
    )
    .join("");

  const discount = params.discount
    ? `                <tr>
                  <td colspan="3" class="total">
                    Cумма со скидкой (${escapeHtml(params.discount)}):
                  </td>
                  <td>${escapeHtml(params.discounted_price)}</td>
                </tr>
`
    : "";

  const shopLink = params.is_gerdacollection
    ? `            <a href="https://gerdacollection.ru?utm_source=invoicemail" target="_blank">gerdacollection.ru</a><br />
`
    : `            <a href="https://gerda.msk.ru?utm_source=invoicemail" target="_blank">gerda.msk.ru</a><br />
`;

  return `<html lang="ru">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Подтверждение заказа</title>
    <style>
      body {
        font-family: Arial, sans-serif;
        background-color: #f4f4f4;
        color: #333;
        margin: 0;
        padding: 0;
        -webkit-text-size-adjust: 100%;
      }
      .container {
        width: 100%;
        max-width: 650px;
        min-width: 500px;
        margin: 0px auto;
        background-color: #ffffff;
        border: 1px solid #e0e0e0;
        box-shadow: 0 0 10px rgba(0, 0, 0, 0.1);
        padding: 20px;
        border-radius: 10px;
        box-sizing: border-box;
      }
      .header {
        text-align: center;
        padding-bottom: 20px;
        border-bottom: 1px solid #e0e0e0;
      }
      .header h1 {
        font-size: 24px;
        margin: 0;
        color: #2c3e50;
      }
      .content {
        padding: 20px 0;
      }
      .content p {
        font-size: 16px;
        line-height: 1.6;
        word-wrap: break-word;
      }
      .order-info {
        background-color: #f2f2f2;
        padding: 15px;
        border-radius: 12px;
        margin: 20px 0;
        box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
      }
      .order-info p {
        margin: 3px 0;
        font-size: 15px;
        line-height: 1.3;
        word-wrap: break-word;
      }
      .order-details {
        margin-bottom: 20px;
      }
      .order-details table {
        width: 100%;
        border-collapse: collapse;
        table-layout: fixed;
      }
      .order-details th,
      .order-details td {
        padding: 7px;
        border: 1px solid #d6d6d6;
        font-size: 13px;
        word-break: break-word;
      }
      .order-details th {
        background-color: #f8f8f8;
      }
      .total {
        font-weight: bold;
        text-align: right;
      }
      .order-payment {
        margin-top: 20px;
        margin-bottom: 20px;
        text-align: center;
      }
      .order-payment h2 {
        font-size: 20px;
        margin-bottom: 10px;
      }
      .order-payment p {
        margin: 5px 0;
        background-color: transparent;
        word-wrap: break-word;
      }
      .payment-notice {
        font-size: 14px;
        color: #555555;
        margin-top: 20px;
        text-align: center;
        background-color: rgba(0, 0, 0, 0.05);
        padding: 10px;
        border-radius: 5px;
      }
      .payment-notice a {
        color: #555555;
        text-decoration: underline;
      }
      .payment-notice a:hover {
        color: #3498db;
      }
      .footer {
        text-align: center;
        margin-top: 20px;
        padding-top: 20px;
        border-top: 1px solid #e0e0e0;
        font-size: 14px;
        color: #777;
        word-wrap: break-word;
      }
      .footer a {
        color: #3498db;
        text-decoration: none;
      }
      .footer a:hover {
        text-decoration: underline;
      }
    </style>
  </head>
  <body>
    <div class="container">
      <div class="header">
        <h1>Благодарим вас за заказ в нашем интернет-магазине!</h1>
      </div>
      <div class="content">
        <p>Пожалуйста, проверьте правильность информации.</p>
        <div class="order-info">
          <p><strong>Ф.И.О. получателя:</strong> ${escapeHtml(params.name)}</p>
          <p><strong>Адрес доставки:</strong> ${escapeHtml(params.address)}</p>
          <p><strong>Телефон:</strong> ${escapeHtml(params.phone)}</p>
          <p><strong>E-mail:</strong> ${escapeHtml(params.email)}</p>
          <p><strong>Способ доставки:</strong> ${escapeHtml(params.delivery_type)}</p>
        </div>
        <div class="order-details">
          <h2>Ваш заказ номер №${escapeHtml(params.order_number)}</h2>
          <table>
            <thead>
              <tr>
                <th style="width: 50%">Наименование товара</th>
                <th style="width: 15%">Цена</th>
                <th style="width: 20%">Кол-во</th>
                <th style="width: 15%">Сумма</th>
              </tr>
            </thead>
            <tbody>
${goods}              <tr>
                <td colspan="3" class="total">Сумма заказа:</td>
                <td>${escapeHtml(params.total_price)}</td>
              </tr>
${discount}              <tr>
                <td colspan="3" class="total">
                  Cумма предоплаты (Стоимость доставки):
                </td>
                <td>${escapeHtml(params.prepayment)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="order-payment" style="text-align: center; margin-top: 25px; margin-bottom: 25px">
          <h2 style="font-size: 20px; margin-bottom: 15px; color: #2c3e50">
            Оплата заказа
          </h2>
          <p style="font-size: 16px; margin-bottom: 20px; color: #333">
            Откройте ссылку для оплаты:
          </p>

          <a
            href="${escapeHtml(params.PaymentURL)}"
            target="_blank"
            style="
              display: inline-block;
              background-color: #3498db;
              color: #ffffff !important;
              padding: 14px 28px;
              font-size: 18px;
              font-weight: bold;
              text-decoration: none;
              border-radius: 8px;
              margin-top: 10px;
            "
          >
            Оплатить доставку
          </a>

          <p style="font-size: 14px; margin-top: 15px; color: #555">
            Если ссылка не открывается, скопируйте её вручную:<br />
            <span style="word-break: break-all">${escapeHtml(params.PaymentURL)}</span>
          </p>
        </div>
      </div>

      <div class="footer">
        Если у вас возникли вопросы, пожалуйста, свяжитесь с нашей службой поддержки.
        <br />
        С уважением, команда интернет-магазина Gerda
        <p>
          Меховой Салон GERDA<br />
${shopLink}          +7(495)995-58-28<br />
          8(800)333-43-85
        </p>
      </div>
    </div>
  </body>
</html>`;
}
